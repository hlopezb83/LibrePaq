import { amountCents, bank, currencyRate, effectiveAccount, fail, line, trade } from './cuentas';
import { mxnCents } from './moneda';
import { accountCurrency, treasuryAccount } from './traspasos';
import type { Plan, PlanContext, Proposal } from './types';

export function opening(p: Proposal, ctx: PlanContext, plan: Plan) {
  const d = p.data, opts = ctx.options;
  const isBank = p.source.startsWith('opening:') && (p.kind === 'receipt' || p.kind === 'payment');
  if (!opts.openingVerified || !d.cutoff || opts.date < d.cutoff ||
    ((!isBank || !p.previous_poliza_id) && opts.date !== d.cutoff) ||
    (isBank ? d.date > d.cutoff : d.date >= d.cutoff)) {
    fail('Verifica el saldo faltante y el corte antes de registrar la apertura.');
  }
  if (!isBank && !['sale', 'purchase', 'sale_credit', 'purchase_credit', 'advance'].includes(p.kind)) {
    fail('Tipo de apertura no reconocido.');
  }
  if (isBank && (!d.bankId || p.source !== 'opening:' + d.bankId || d.amount !== d.openAmount || d.amount <= 0)) {
    fail('Verifica la identidad y el saldo de origen de la apertura bancaria.');
  }
  const exists = d.existingBalance;
  if (exists == null || !Number.isFinite(exists) || !d.openingAccount) {
    fail('Falta cotejar el saldo contable del auxiliar a la fecha de corte.');
  }
  const rate = currencyRate(d.currency, d.rate);
  const amount = isBank ? d.openAmount : opts.openingAmount;
  if (d.openAmount == null || d.openAmount <= 0 || amount == null || !Number.isFinite(amount) ||
    amount < 0 || amountCents(amount) / 100 !== amount || amountCents(amount) > amountCents(d.openAmount)) {
    fail('Indica el saldo documental faltante entre cero y el saldo de origen.');
  }
  const account = isBank ? treasuryAccount(ctx, bank(p))
    : p.kind === 'advance' ? effectiveAccount(ctx, 'role:advance_supplier')
    : trade(ctx, p, p.kind.startsWith('purchase'));
  if (d.openingAccount !== account.id) {
    fail('Cambió el auxiliar de apertura. Reprocesa el movimiento para volver a cotejarlo.');
  }
  const sign = p.kind === 'purchase' || p.kind === 'sale_credit' || p.kind === 'payment' ? -1 : 1;
  const diff = sign * mxnCents(amount, rate) - (isBank ? amountCents(exists) : 0);
  let nominal = d.currency !== 'MXN' ? sign * amount : undefined;
  if (isBank) {
    accountCurrency(account, d.currency);
    if (d.currency !== 'MXN') {
      const prior = ctx.bankNominal ?? (exists === 0 ? 0 : fail('Verifica el saldo en moneda original del banco.'));
      nominal = (sign * amountCents(amount) - amountCents(prior)) / 100;
      if (mxnCents(nominal, rate) !== diff) {
        fail('La paridad y el saldo previo requieren conciliación en moneda original.');
      }
    }
  } else {
    // El mayor entrega la naturaleza del auxiliar. Una nota de crédito disminuye ese saldo.
    const covered = Math.max(0, amountCents(exists) * (p.kind.endsWith('_credit') ? -1 : 1));
    const missing = Math.max(0, mxnCents(d.openAmount, rate) - covered);
    if (Math.abs(diff) > missing) fail('El importe excede el saldo faltante en el auxiliar al corte.');
    if (d.foreign && p.kind.startsWith('purchase')) {
      // En la apertura no se inserta un nuevo CFDI. La vista previa fija también la identidad del tercero.
      const supplier = ctx.parties.find(t => t.companyId === ctx.companyId && t.id === opts.thirdPartyId);
      plan.poliza.foreignSupplierId = opts.thirdPartyId;
      plan.poliza.foreignTaxId = supplier?.idFiscal?.trim().toUpperCase();
      plan.poliza.foreignCountry = supplier?.pais?.trim().toUpperCase();
    }
  }
  plan.poliza.openingVerified = true;
  plan.poliza.openingSourceAmount = amount;
  if (!diff) {
    plan.poliza.evidenceOnly = true;
    return;
  }
  const offset = effectiveAccount(ctx, 'role:opening');
  if (offset.type !== 'CAPITAL') fail('La contrapartida de apertura debe ser de capital.');
  plan.movements = [
    line(p, account, diff, nominal, rate, d.currency),
    line(p, offset, -diff),
  ];
}
