import type { Account } from '../../shared/types';
import { fromCents } from '../../shared/engine/invariants-and-math';
import { mxnCents, paymentCents } from './moneda';
import { amountCents, bank, currencyRate, effectiveAccount, fail, line } from './cuentas';
import { isUnappliedBankEvent } from './sinAplicacion';
import { treasuryConflict } from './enlace';
import type { Movement, PlanContext, Proposal } from './types';

export function positive(value: number | undefined, label: string): number {
  if (!Number.isFinite(value) || !(Number(value) > 0)) fail('Falta un importe positivo para ' + label + '.');
  return Number(value);
}
export function accountCurrency(a: Account, currency: string) {
  if (a.currency !== currency && !(currency === 'EUR' && a.currency === 'MXN')) {
    fail('La moneda de ' + a.code + ' no corresponde a ' + currency + '.');
  }
}
export function treasuryAccount(ctx: PlanContext, key: string) {
  const account = effectiveAccount(ctx, key);
  const conflict = treasuryConflict(ctx.companyId, key, account, ctx.mappings);
  if (conflict) fail(conflict);
  return account;
}
export function bankLine(p: Proposal, ctx: PlanContext, sign: number, amount = p.data.amount) {
  const { bankCurrency, bankAmount, bankRate, currency } = p.data;
  const converted = bankCurrency !== undefined || bankAmount !== undefined || bankRate !== undefined;
  if (converted && !p.data.bankId) fail('Falta identificar la cuenta del movimiento bancario.');
  const a = treasuryAccount(ctx, bank(p)), rate = currencyRate(currency, p.data.rate);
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
export function transfer(p: Proposal, ctx: PlanContext): Movement[] {
  const d = p.data;
  if (!d.bankId || !d.targetBankId || d.bankId === d.targetBankId || !d.targetCurrency) {
    fail('Define dos cuentas bancarias distintas y su moneda.');
  }
  const destination = treasuryAccount(ctx, 'bank:' + d.targetBankId);
  const source = bankLine(p, ctx, -1);
  if (source.accountId === destination.id) {
    fail('Las cuentas de origen y destino usan la misma equivalencia.');
  }
  accountCurrency(destination, d.targetCurrency);
  const target = positive(d.targetAmount, 'destino');
  if (!['USD', 'EUR', 'MXN'].includes(d.targetCurrency) || fromCents(amountCents(target)) !== target) {
    fail('Verifica el importe y la moneda del banco de destino.');
  }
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
      currencyRate(d.targetCurrency, fromCents(valuation) / target),
      d.targetCurrency,
    ),
  ];
  const difference = valuation - amountCents(source.abono);
  if (d.currency === d.targetCurrency && difference ||
    d.fx != null && amountCents(d.fx) !== difference) {
    fail('El diferencial de la transferencia no concilia con los movimientos bancarios.');
  }
  if (difference) {
    rows.push(line(p, effectiveAccount(ctx, difference > 0 ? 'role:fx_gain' : 'role:fx_loss'), -difference));
  }
  if (d.fee !== undefined && d.fee !== 0) {
    const charge = bankLine(p, ctx, -1, positive(d.fee, 'comisión bancaria'));
    rows.push(charge, line(p, effectiveAccount(ctx, 'role:fee'), amountCents(charge.abono)));
  }
  return rows;
}
