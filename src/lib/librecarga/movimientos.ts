import type { Account } from '../../shared/types';
import { mxnCents } from './moneda';
import { amountCents, bank, category, currencyRate, effectiveAccount, fail, line, trade } from './cuentas';
import { isUnappliedBankEvent } from './sinAplicacion';
import { sourceDigest } from './huellaPdf';
import { allocate } from './distribucion';
import { validateAccrualAccount } from './devengos';
import type { Movement, PlanContext, Proposal } from './types';
import { addRounding, applicationGuard, appliedValue, postedAccount, settlement } from './aplicaciones';
import { bankLine, positive, transfer, treasuryAccount } from './traspasos';

export function operationMovements(p: Proposal, ctx: PlanContext): Movement[] {
  if (isUnappliedBankEvent(p) && !['receipt', 'payment'].includes(p.kind)) {
    fail('La cartola debe clasificarse como cobro o pago bancario.');
  }
  const d = p.data,
    nominal = positive(d.amount, 'operación'),
    rate = currencyRate(d.currency, d.rate),
    cents = mxnCents(nominal, rate);
  const role = (r: string) => (r === 'advance_supplier' && postedAccount(ctx, ctx.advanceAccount))
    || effectiveAccount(ctx, 'role:' + r);
  const nominalLine = (a: Account, v: number) =>
    line(p, a, v, d.currency === 'MXN' ? undefined : Math.sign(v) * nominal, rate, d.currency);
  const economic = (a: Account, v: number) => allocate(nominalLine(a, v), p, ctx);
  switch (p.kind) {
    case 'receipt':
    case 'payment':
      return settlement(p, ctx, p.kind === 'receipt');
    case 'transfer':
      return transfer(p, ctx);
    case 'advance':
      return [nominalLine(role('advance_supplier'), cents), bankLine(p, ctx, -1)];
    case 'advance_refund':
      return [bankLine(p, ctx, 1), nominalLine(role('advance_supplier'), -cents)];
    case 'advance_apply': {
      if (!d.applications?.length) fail('Falta la factura y su aplicación de anticipo.');
      let rounding = 0;
      const document = applicationGuard(p, ctx, false);
      const appliedRows = d.applications.map((a, index) => {
        const doc = document(a);
        const r = currencyRate(a.currency, doc?.tipoCambio ?? a.rate), nominalApplied = positive(a.applied, 'aplicación');
        const expected = mxnCents(nominalApplied, r);
        const debt = appliedValue(expected, a.currency, a.appliedMxn);
        rounding += expected - debt;
        return {
          ...line(
            p,
            postedAccount(ctx, ctx.applicationAccounts?.[index]) ?? trade(ctx, p, true),
            debt,
            a.currency === 'MXN' ? undefined : nominalApplied,
            r,
            a.currency,
          ),
          referencia: a.uuid || a.id,
        };
      });
      const applied = appliedRows.reduce((n, row) => n + amountCents(row.cargo), 0);
      const used = d.applications.reduce((n, a) => n + amountCents(positive(a.amount, 'anticipo')), 0);
      if (used !== amountCents(nominal)) fail('El anticipo y las aplicaciones no concilian.');
      const historical = currencyRate(d.currency, d.advanceRate);
      const expected = mxnCents(nominal, historical);
      const book = appliedValue(expected, d.currency, d.advanceMxn);
      rounding += book - expected;
      const rows = [...appliedRows, line(
        p, role('advance_supplier'), -book, d.currency === 'MXN' ? undefined : -nominal, historical, d.currency,
      )];
      addRounding(p, ctx, rows, rounding);
      const difference = applied + rounding - book;
      if (difference) {
        rows.push(line(p, role(difference > 0 ? 'fx_gain' : 'fx_loss'), -difference));
      }
      return rows;
    }
    case 'adjustment': {
      const [applied] = d.applications ?? [];
      if (
        !/^cxp:[0-9a-f-]{36}$/i.test(d.support ?? '') || d.bankId || !applied ||
        d.applications?.length !== 1 || applied.currency !== d.currency ||
        amountCents(applied.applied) !== amountCents(nominal)
      ) fail('Verifica la autorización y el importe del cierre sin pago en LibreCarga.');
      const debit = trade(ctx, p, true), credit = category(ctx, p, 'adjustment');
      if ([debit, credit].some((a) =>
        a.code.startsWith('102') || ctx.mappings.some((m) =>
          m.company_id === ctx.companyId && m.account_id === a.id && /^(bank|cash):/.test(m.key)
        )
      )) fail('El cierre sin pago requiere cuentas sin movimiento de efectivo.');
      return [nominalLine(debit, cents), nominalLine(credit, -cents)];
    }
    case 'commission':
    case 'accrual_cost':
    case 'accrual_income': {
      const income = p.kind === 'accrual_income', key = income ? 'revenue' : 'cost';
      const balance = p.kind === 'commission' ? 'commission_payable' : p.kind;
      const contra = validateAccrualAccount('role:' + balance, role(balance));
      const first = d.allocations?.[0];
      const specific = first && d.allocations?.every(a => a.thirdParty || a.category)
        ? first.thirdParty ? 'role:third_party' : 'category:' + p.kind + ':' + first.category : undefined;
      const account = specific ? effectiveAccount(ctx, specific) : validateAccrualAccount('role:' + key, category(ctx, p, key));
      return income ? [line(p, contra, cents), ...economic(account, -cents)]
        : [...economic(account, cents), line(p, contra, -cents)];
    }
    case 'commission_payment':
      if (d.bankId || d.support?.startsWith('bank:')) {
        if (!d.bankId || !/^bank:[0-9a-f-]{36}$/.test(d.support ?? '') || d.currency !== 'MXN') {
          fail('Identifica primero el cargo bancario en la liquidación de LibreCarga.');
        }
        const payable = role('commission_payable'), clearing = role('unapplied_payment');
        const cash = treasuryAccount(ctx, bank(p));
        if (clearing.type !== 'ACTIVO' || payable.type !== 'PASIVO' || [payable.id, cash.id].includes(clearing.id)) {
          fail('Asigna cuentas distintas para comisiones por pagar, pagos por identificar y banco.');
        }
        return [line(p, payable, cents), line(p, clearing, -cents)];
      }
      return [line(p, validateAccrualAccount('role:commission_payable', role('commission_payable')), cents), bankLine(p, ctx, -1)];
    case 'insurance':
      return [...economic(category(ctx, p, 'cost'), cents), line(p, trade(ctx, p, true), -cents)];
    case 'purchase':
    case 'purchase_credit': {
      if (!d.foreign || !d.support || !d.thirdParty) {
        fail('Se requiere soporte del proveedor extranjero y la identidad del tercero.');
      }
      if (!sourceDigest(d.support)) fail('Falta un PDF original acreditado con SHA-256.');
      const debit = p.kind === 'purchase' ? cents : -cents;
      return [...economic(category(ctx, p, 'cost'), debit), nominalLine(trade(ctx, p, true), -debit)];
    }
    default:
      return fail('Evento sin tratamiento operativo.');
  }
}
