import { FISCAL_ACCOUNT_ROLES } from '../../shared/sat-constants';
import { currencyRate, effectiveAccount, fail, line } from './cuentas';
import { mxnCents } from './moneda';
import type { Movement, PlanContext, Proposal } from './types';

export function isUnappliedBankEvent(p: Proposal) {
  return p.source.startsWith('bank:') || p.data.category === 'banco_sin_aplicacion';
}
export function unappliedCounterpart(p: Proposal, ctx: PlanContext, receipt: boolean): Movement {
  const d = p.data, prefix = 'bank:';
  if (
    !p.source.startsWith(prefix) || !d.support?.trim() || d.support !== p.source.slice(prefix.length) ||
    d.category !== 'banco_sin_aplicacion' || !d.bankId || d.state !== 'active' || !(d.amount > 0) ||
    d.applications?.length || d.supplierBatch || d.relatedUuid || d.paymentId || d.uuid || d.fx
  ) fail('La cartola requiere movimiento bancario vigente, soporte coincidente e importe sin aplicación.');
  const key = receipt ? 'role:unapplied_receipt' : 'role:unapplied_payment';
  const account = effectiveAccount(ctx, key);
  const isPortfolio = ctx.mappings.some((m) =>
    m.company_id === ctx.companyId && m.account_id === account.id &&
    (m.key.startsWith('party:') || ['role:receivable', 'role:payable'].includes(m.key))
  );
  const fiscal = Object.entries(FISCAL_ACCOUNT_ROLES).some(([role, f]) =>
    /IVA|ISR|IEPS|RETEN|CLIENTES|PROVEEDORES|BANCO_PRINCIPAL/.test(role) &&
    (account.code === f.code || account.satGroupCode === f.satGroupCode ||
      f.aliases.some(code => code === account.code))
  );
  if (account.type !== (receipt ? 'PASIVO' : 'ACTIVO') || isPortfolio || fiscal) {
    fail(
      'Asigna a ' + key +
        ' una cuenta de cobros o pagos por identificar, distinta de bancos, cartera e impuestos.',
    );
  }
  const sign = receipt ? -1 : 1, rate = currencyRate(d.currency, d.rate);
  return line(
    p,
    account,
    sign * mxnCents(d.amount, rate),
    d.currency === 'MXN' ? undefined : sign * d.amount,
    rate,
    d.currency,
  );
}
