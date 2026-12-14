import type { Account } from '../../shared/types';
import { fromCents } from '../../shared/engine/invariants-and-math';
import { mxnCents, paymentCents } from './moneda';
import { amountCents, bank, category, currencyRate, effectiveAccount, fail, line, trade } from './cuentas';
import { isUnappliedBankEvent, unappliedCounterpart } from './sinAplicacion';
import { sourceDigest } from './huellaPdf';
import { allocate } from './distribucion';
import type { Movement, PlanContext, Proposal } from './types';

function positive(value: number | undefined, label: string): number {
  if (!Number.isFinite(value) || !(Number(value) > 0)) fail('Falta un importe positivo para ' + label + '.');
  return Number(value);
}
export function accountCurrency(a: Account, currency: string) {
  if (a.currency !== currency && !(currency === 'EUR' && a.currency === 'MXN')) {
    fail('La moneda de ' + a.code + ' no corresponde a ' + currency + '.');
  }
}
function bankLine(p: Proposal, ctx: PlanContext, sign: number, amount = p.data.amount) {
  const { bankCurrency, bankAmount, bankRate, currency } = p.data;
  const converted = bankCurrency !== undefined || bankAmount !== undefined || bankRate !== undefined;
  if (converted && !p.data.bankId) fail('Falta identificar la cuenta del movimiento bancario.');
  const a = effectiveAccount(ctx, bank(p)), rate = currencyRate(currency, p.data.rate);
  if (converted) {
    if (
      !['receipt', 'payment'].includes(p.kind) || isUnappliedBankEvent(p) ||
      !bankCurrency || !bankRate || !bankAmount || bankAmount <= 0 ||
      fromCents(amountCents(bankAmount)) !== bankAmount
    ) fail('Falta verificar el movimiento bancario en la moneda de la cuenta.');
    accountCurrency(a, bankCurrency);
    const pesos = mxnCents(amount, rate);
    // La división a dos decimales puede perder centavos al multiplicar de
    // regreso. El mayor en MXN conserva el valor exacto de la transferencia.
    const expected = bankCurrency === 'USD' && currency === 'MXN' && bankRate > 1
      ? paymentCents(amount, bankRate)
      : bankCurrency === 'MXN' && currency === 'USD' && bankRate === 1 && rate > 1 ? pesos : 0;
    if (expected !== amountCents(bankAmount)) fail('El movimiento bancario no concilia con la paridad del pago.');
    return line(p, a, sign * pesos, bankCurrency === 'MXN' ? undefined : sign * bankAmount, bankRate, bankCurrency);
  }
  accountCurrency(a, p.data.currency);
  return line(
    p,
    a,
    sign * mxnCents(amount, rate),
    p.data.currency === 'MXN' ? undefined : sign * amount,
    rate,
    p.data.currency,
  );
}
// Una aplicación resta saldos convertidos por separado. La diferencia frente
// a convertir sólo el importe aplicado es a lo sumo de un centavo.
function appliedValue(nominal: number, currency: string, value: number | null | undefined): number {
  if (value === undefined) return nominal;
  const exact = positive(value ?? undefined, 'saldo aplicado en pesos');
  const cents = amountCents(exact);
  if (currency === 'MXN' || fromCents(cents) !== exact || Math.abs(cents - nominal) > 1) {
    fail('Verifica el redondeo de la aplicación en moneda documental.');
  }
  return cents;
}

function addRounding(p: Proposal, ctx: PlanContext, rows: Movement[], rounding: number) {
  if (!rounding) return;
  const account = effectiveAccount(ctx, 'role:rounding');
  if (
    account.currency !== 'MXN' || !['GASTOS', 'INGRESOS', 'COSTOS'].includes(account.type) ||
    rows.some((r) => r.accountId === account.id) ||
    ctx.mappings.some((m) => m.company_id === ctx.companyId && m.account_id === account.id &&
      ['role:fx_gain', 'role:fx_loss'].includes(m.key))
  ) fail('Elige una cuenta de resultados en pesos exclusiva para el redondeo de parcialidades.');
  rows.push({ ...line(p, account, rounding), concepto: 'Redondeo de parcialidades · ' + p.data.reference });
}

function postedAccount(ctx: PlanContext, id: string | null | undefined) {
  if (!id) return undefined;
  return ctx.accounts.find(a => a.id === id && a.companyId === ctx.companyId && a.isAffectable)
    ?? fail('El auxiliar original no está disponible. Revisa la póliza vinculada.');
}
function settlement(p: Proposal, ctx: PlanContext, receipt: boolean): Movement[] {
  const d = p.data, sign = receipt ? 1 : -1, cash = bankLine(p, ctx, sign);
  if (isUnappliedBankEvent(p)) return [cash, unappliedCounterpart(p, ctx, receipt)];
  const applications = d.applications?.length
    ? d.applications
    : [{ uuid: d.relatedUuid, amount: d.amount, applied: d.amount, currency: d.currency, rate: d.rate }];
  const applied = applications.reduce((n, a) => n + amountCents(positive(a.amount, 'aplicación')), 0);
  if (applied !== amountCents(d.amount)) fail('El movimiento no coincide con la suma de las aplicaciones.');
  // Un único cargo bancario se convierte una vez. Las aplicaciones se
  // valúan por documento y la suma puede diferir en más de un centavo.
  const paymentRate = currencyRate(d.currency, d.rate);
  let rounding = sign * (applications.reduce((sum, a) => sum + mxnCents(a.amount, paymentRate), 0)
    - mxnCents(d.amount, paymentRate));
  const counterpart = applications.map((a, index) => {
    const doc = ctx.documents.find((i) =>
      i.companyId === ctx.companyId && i.uuid.toUpperCase() === a.uuid?.toUpperCase()
    );
    if (
      a.uuid &&
      (!doc || doc.statusSat === 'CANCELADO' || doc.direction !== (receipt ? 'EMITIDO' : 'RECIBIDO'))
    ) fail('Confirma la factura relacionada vigente en la bóveda.');
    if (doc && a.currency !== doc.moneda) fail('La moneda aplicada difiere de la factura.');
    const account = postedAccount(ctx, ctx.applicationAccounts?.[index]) ?? (doc?.metodoPago === 'PUE'
      ? effectiveAccount(ctx, receipt ? 'clearing:receipt' : 'clearing:payment')
      : trade(ctx, p, !receipt));
    const rate = currencyRate(a.currency, doc?.tipoCambio ?? a.rate);
    const amount = positive(a.applied, 'importe aplicado');
    if (a.currency === d.currency && amountCents(amount) !== amountCents(a.amount)) {
      fail('El importe aplicado en la moneda del pago no coincide con la transferencia.');
    }
    const nominal = mxnCents(amount, rate);
    let debt = nominal;
    if ('appliedMxn' in a && a.appliedMxn !== undefined) {
      if (a.rate !== rate) fail('Verifica el redondeo de la aplicación en moneda documental.');
      debt = appliedValue(nominal, a.currency, a.appliedMxn);
      rounding += sign * (debt - nominal);
    }
    return line(
      p,
      account,
      -sign * debt,
      a.currency === 'MXN' ? undefined : -sign * amount,
      rate,
      a.currency,
    );
  });
  const rows = [cash, ...counterpart];
  addRounding(p, ctx, rows, rounding);
  const diff = rows.reduce((sum, m) => sum + amountCents(m.cargo) - amountCents(m.abono), 0);
  if (Math.abs(diff - sign * amountCents(d.fx || 0)) > 1) {
    fail('La valuación de las aplicaciones y el diferencial cambiario no concilian.');
  }
  if (diff) rows.push(line(p, effectiveAccount(ctx, diff > 0 ? 'role:fx_gain' : 'role:fx_loss'), -diff));
  return rows;
}
function transfer(p: Proposal, ctx: PlanContext): Movement[] {
  const d = p.data;
  if (!d.bankId || !d.targetBankId || d.bankId === d.targetBankId || !d.targetCurrency) {
    fail('Define dos cuentas bancarias distintas y su moneda.');
  }
  const destination = effectiveAccount(ctx, 'bank:' + d.targetBankId);
  const source = bankLine(p, ctx, -1);
  if (source.accountId === destination.id) {
    fail('Las cuentas de origen y destino usan la misma equivalencia.');
  }
  accountCurrency(destination, d.targetCurrency);
  const target = positive(d.targetAmount, 'destino');
  const valuation = d.targetCurrency === 'MXN'
    ? amountCents(target)
    : amountCents(source.abono) + amountCents(d.fx || 0);
  if (valuation <= 0) fail('La valuación del destino debe ser positiva.');
  if (d.targetCurrency === d.currency && amountCents(target) !== amountCents(d.amount)) {
    fail('Una transferencia en la misma moneda tiene importes diferentes.');
  }
  const rows = [
    source,
    line(
      p,
      destination,
      valuation,
      d.targetCurrency === 'MXN' ? undefined : target,
      fromCents(valuation) / target,
      d.targetCurrency,
    ),
  ];
  const difference = valuation - amountCents(source.abono);
  if (difference) {
    rows.push(line(p, effectiveAccount(ctx, difference > 0 ? 'role:fx_gain' : 'role:fx_loss'), -difference));
  }
  if (d.fee !== undefined && d.fee !== 0) {
    const charge = bankLine(p, ctx, -1, positive(d.fee, 'comisión bancaria'));
    rows.push(charge, line(p, effectiveAccount(ctx, 'role:fee'), amountCents(charge.abono)));
  }
  return rows;
}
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
      const appliedRows = d.applications.map((a, index) => {
        const r = currencyRate(a.currency, a.rate), nominalApplied = positive(a.applied, 'aplicación');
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
      return [...economic(category(ctx, p, 'cost'), cents), line(p, role('commission_payable'), -cents)];
    case 'commission_payment':
      if (d.bankId || d.support?.startsWith('bank:')) {
        if (!d.bankId || !/^bank:[0-9a-f-]{36}$/.test(d.support ?? '') || d.currency !== 'MXN') {
          fail('Identifica primero el cargo bancario en la liquidación de LibreCarga.');
        }
        const payable = role('commission_payable'), clearing = role('unapplied_payment');
        const cash = effectiveAccount(ctx, bank(p));
        if (clearing.type !== 'ACTIVO' || payable.type !== 'PASIVO' || [payable.id, cash.id].includes(clearing.id)) {
          fail('Asigna cuentas distintas para comisiones por pagar, pagos por identificar y banco.');
        }
        return [line(p, payable, cents), line(p, clearing, -cents)];
      }
      return [line(p, role('commission_payable'), cents), bankLine(p, ctx, -1)];
    case 'insurance':
      return [...economic(category(ctx, p, 'cost'), cents), line(p, trade(ctx, p, true), -cents)];
    case 'accrual_cost':
      return [...economic(category(ctx, p, 'cost'), cents), line(p, role('accrual_cost'), -cents)];
    case 'accrual_income':
      return [line(p, role('accrual_income'), cents), ...economic(category(ctx, p, 'revenue'), -cents)];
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
