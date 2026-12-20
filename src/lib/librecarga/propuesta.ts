import { validateDoubleEntryMovements } from '../../shared/engine/invariants-and-math';
import { amountCents, bank, currencyRate, effectiveAccount, fail, line, trade } from './cuentas';
import { sourceDigest } from './huellaPdf';
import { documentMovements } from './documentos';
import { accountCurrency, operationMovements } from './movimientos';
import { supplierRepScope } from './rep';
import { mxnCents } from './moneda';
import { kindLabel, type Plan, type PlanContext, type Proposal } from './types';

export const isFiscal = (p: Proposal) =>
  ['sale', 'purchase', 'sale_credit', 'purchase_credit', 'rep'].includes(p.kind) && !p.data.foreign;
export function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T12:00:00Z')) &&
    new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
}
function statement(p: Proposal) {
  return ['receipt', 'payment'].includes(p.kind) && p.source.startsWith('bank:') &&
    p.data.category === 'banco_sin_aplicacion';
}
export function initialReviewDate(p: Proposal) {
  const d = p.data;
  if (d.state === 'cancelled') return d.cancelledOn || '';
  if (d.opening) return d.cutoff || d.date;
  return statement(p) && d.reclassifiedOn && d.reclassifiedOn > d.date ? d.reclassifiedOn : d.date;
}
export function minimumReviewDate(p: Proposal, previousJournalDate?: string) {
  const d = p.data;
  if (p.previous_poliza_id) {
    return [d.date, previousJournalDate, statement(p) ? d.reclassifiedOn : undefined,
      d.state === 'cancelled' ? d.cancelledOn : undefined]
      .reduce<string>((last, day) => day && validDate(day) && day > last ? day : last, d.date);
  }
  if (statement(p)) return initialReviewDate(p);
  if (p.kind === 'rep') return p.source.startsWith('supplier:') ? d.date : d.paymentOn ?? d.date;
  if (p.kind === 'accrual_cost' || p.kind === 'accrual_income') return d.date;
  return undefined;
}
function opening(p: Proposal, ctx: PlanContext, plan: Plan) {
  const d = p.data,
    opts = ctx.options,
    isBank = p.source.startsWith('opening:') && (p.kind === 'receipt' || p.kind === 'payment');
  if (!opts.openingVerified || !d.cutoff || d.date >= d.cutoff && !isBank || opts.date < d.cutoff) {
    fail('Verifica el saldo faltante y el corte antes de registrar la apertura.');
  }
  if (d.openAmount === undefined || !Number.isFinite(d.openAmount)) {
    fail('Falta el saldo documental al corte.');
  }
  if (!isBank && !['sale', 'purchase', 'sale_credit', 'purchase_credit', 'advance'].includes(p.kind)) {
    fail('Tipo de apertura no reconocido.');
  }
  const rate = currencyRate(d.currency, d.rate);
  const amount = isBank ? d.openAmount : opts.openingAmount;
  if (
    amount === undefined || !Number.isFinite(amount) ||
    (!isBank && (amount < 0 || amountCents(amount) > amountCents(Math.abs(d.openAmount))))
  ) fail('Indica el saldo documental faltante entre cero y el saldo de origen.');
  const sign = p.kind === 'purchase' || p.kind === 'sale_credit' ? -1 : 1;
  const exists = d.existingBalance;
  if (isBank && (exists === undefined || !Number.isFinite(exists))) {
    fail('Falta el saldo contable verificado de la cuenta bancaria.');
  }
  const diff = isBank
    ? (p.kind === 'payment' ? -1 : 1) * mxnCents(amount, rate) - amountCents(exists!)
    : sign * mxnCents(amount, rate);
  plan.poliza.openingVerified = true;
  plan.poliza.openingSourceAmount = amount;
  let nominal = d.currency !== 'MXN' ? sign * amount : undefined;
  if (isBank) {
    accountCurrency(effectiveAccount(ctx, bank(p)), d.currency);
    if (d.currency !== 'MXN') {
      const prior = ctx.bankNominal ?? (exists === 0 ? 0 : fail('Verifica el saldo en moneda original del banco.'));
      nominal = ((p.kind === 'payment' ? -1 : 1) * amountCents(amount) - amountCents(prior)) / 100;
      if (Math.sign(nominal) * mxnCents(Math.abs(nominal), rate) !== diff) {
        fail('La paridad y el saldo previo requieren conciliación en moneda original.');
      }
    }
  }
  if (!diff) {
    plan.poliza.evidenceOnly = true;
    return;
  }
  const account = isBank
    ? effectiveAccount(ctx, bank(p))
    : p.kind === 'advance'
    ? effectiveAccount(ctx, 'role:advance_supplier')
    : trade(ctx, p, p.kind.startsWith('purchase'));
  if (d.openingAccount && d.openingAccount !== account.id) {
    fail('Cambió el auxiliar de apertura. Reprocesa el movimiento para volver a cotejarlo.');
  }
  // El importe confirmado en moneda original corresponde al auxiliar, no al capital de apertura.
  plan.movements = [
    line(p, account, diff, nominal, rate, d.currency),
    line(p, effectiveAccount(ctx, 'role:opening'), -diff),
  ];
}
export function buildLibreCargaProposal(p: Proposal, ctx: PlanContext): Plan {
  const d = p.data, date = ctx.options.date;
  if (p.company_id !== ctx.companyId || !['pending', 'blocked'].includes(p.status)) {
    fail('La propuesta ya fue resuelta o pertenece a otra empresa.');
  }
  if (!validDate(date) || !validDate(d.date) || ctx.locked) {
    fail('Elige una fecha válida en un período abierto.');
  }
  const reversal = d.state === 'cancelled',
    supplierRep = p.kind === 'rep' && p.source.startsWith('supplier:') && !!ctx.options.repUuid;
  if (p.status === 'blocked' && !supplierRep) {
    fail(p.reason || d.issue || 'La propuesta está bloqueada en el origen.');
  }
  if (d.state === 'excluded') fail(d.issue || 'El origen excluyó este evento.');
  if (reversal && !p.previous_poliza_id) fail('Falta la póliza original para revertir.');
  if (reversal && d.cancelledOn != null && !validDate(d.cancelledOn)) {
    fail('Verifica la fecha de cancelación en LibreCarga.');
  }
  if (reversal && ['payment', 'advance', 'transfer'].includes(p.kind) && !d.cancelledOn && !p.source.startsWith('bank:') &&
    !p.source.startsWith('opening:')) {
    fail(p.kind === 'payment'
      ? 'Reprocesa este pago en LibreCarga para recuperar la fecha efectiva de baja.'
      : 'Reprocesa el movimiento en LibreCarga para recuperar la fecha efectiva de baja.');
  }
  const cartola = statement(p);
  if ((cartola && d.reclassifiedOn != null && !validDate(d.reclassifiedOn)) ||
    (p.kind === 'rep' && d.paymentOn != null && !validDate(d.paymentOn))) {
    fail('Revisa la fecha efectiva del movimiento en LibreCarga.');
  }
  const minimum = minimumReviewDate(p, ctx.previousJournalDate);
  if (minimum && date < minimum) {
    const item = p.previous_poliza_id ? 'La reversión' : cartola ? 'La cartola' : 'La operación';
    fail(item + ' no puede registrarse en una fecha anterior al ' + minimum + '. Elige ese día o una fecha posterior abierta.');
  }
  if (d.state === 'pending' && !supplierRep) fail(d.issue || 'Falta documentación confirmada en el origen.');
  if (
    !cartola && !d.opening && !reversal && !p.previous_poliza_id &&
    !['accrual_cost', 'accrual_income', 'rep'].includes(p.kind) && date !== d.date
  ) fail('La fecha contable debe coincidir con la fecha del evento.');
  const plan: Plan = {
    poliza: {
      tipo: ['receipt', 'advance_refund'].includes(p.kind)
        ? 'INGRESO'
        : ['payment', 'advance', 'commission_payment'].includes(p.kind)
        ? 'EGRESO'
        : 'DIARIO',
      fecha: date,
      ejercicio: Number(date.slice(0, 4)),
      periodo: Number(date.slice(5, 7)),
      concepto: kindLabel[p.kind] + ' · ' + (d.reference || p.source),
      reviewStatus: 'APROBADA',
    },
    movements: [],
    cfdi: null,
  };
  if (reversal) return plan;
  if (d.foreign && d.state === 'active' && p.kind.startsWith('purchase') && !sourceDigest(d.support)) {
    fail('Falta un PDF original acreditado con SHA-256.');
  }
  if (d.opening) opening(p, ctx, plan);
  else if (isFiscal(p)) {
    const scope = supplierRep ? supplierRepScope(p, ctx.cfdi) : p;
    if (scope !== p) plan.poliza.supplierBatchId = d.supplierBatch!.id;
    const fiscal = documentMovements(scope, ctx);
    plan.movements = fiscal.movements;
    plan.poliza.tipo = fiscal.tipo;
    const c = ctx.cfdi!;
    plan.document = { uuid: c.uuid, amount: c.total, currency: c.moneda };
    if (c.polizaId && c.polizaId !== p.previous_poliza_id) {
      fail('El comprobante ya tiene una póliza. Revisa el vínculo existente antes de contabilizar.');
    }
    plan.poliza.cfdiUuid = c.uuid;
    if (supplierRep) plan.poliza.repUuid = c.uuid;
    plan.cfdi = ctx.insertCfdi ?? null;
    if (!plan.movements.length) plan.poliza.evidenceOnly = true;
  } else {
    plan.movements = operationMovements(p, ctx);
    if (d.foreign && p.kind.startsWith('purchase')) {
      plan.cfdi = ctx.insertCfdi ??
        fail('Selecciona el proveedor extranjero y verifica el soporte antes de aprobar.');
      if (!ctx.options.thirdPartyId || plan.cfdi.third_party_id !== ctx.options.thirdPartyId) {
        fail('Revisa el proveedor extranjero seleccionado para el documento de la bóveda.');
      }
      plan.poliza.cfdiUuid = String(plan.cfdi.uuid);
    }
  }
  if (plan.movements.length) {
    const refs = plan.movements.flatMap((m) => m.reclassRule ? [[m.reclassRule.id, m.reclassRule] as const] : []);
    if (refs.length) plan.poliza.reclassRules = [...new Map(refs).values()];
    if (new Set(plan.movements.map((m) => m.accountId)).size < 2) {
      fail('Revisa las equivalencias. Las partidas se compensan dentro de una sola cuenta.');
    }
    validateDoubleEntryMovements(
      plan.movements,
      new Map(ctx.accounts.filter((a) => a.companyId === ctx.companyId).map((a) => [a.id, a])),
    );
  }
  return plan;
}
