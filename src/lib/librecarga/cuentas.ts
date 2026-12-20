import type { Account } from '../../shared/types';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Movement, PlanContext, Proposal } from './types';

export const roleKeys = [
  'receivable',
  'payable',
  'revenue',
  'cost',
  'advance_supplier',
  'commission_payable',
  'accrual_cost',
  'accrual_income',
  'fx_gain',
  'fx_loss',
  'rounding',
  'fee',
  'opening',
  'adjustment',
  'third_party',
  'unapplied_receipt',
  'unapplied_payment',
] as const;
export function fail(message: string): never {
  throw new Error(message);
}
export function currencyRate(currency: string, rate?: number | null): number {
  if (currency === 'MXN') return 1;
  if (!['USD', 'EUR'].includes(currency) || !Number.isFinite(rate) || Number(rate) <= 1) {
    fail('Falta un tipo de cambio válido para ' + currency + '.');
  }
  return Number(rate);
}
export function amountCents(value: number): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(toCents(value))) fail('Importe fuera de rango.');
  return toCents(value);
}
export function effectiveAccount(ctx: PlanContext, ...keys: string[]): Account {
  for (const key of keys) {
    const mapping = ctx.mappings.find((m) => m.company_id === ctx.companyId && m.key === key);
    if (!mapping) continue;
    const account = ctx.accounts.find((a) =>
      a.id === mapping.account_id && a.companyId === ctx.companyId && a.isAffectable
    );
    return account ?? fail('La equivalencia ' + key + ' requiere una cuenta afectable de la empresa.');
  }
  return fail('Configura la equivalencia ' + keys.join(' o ') + '.');
}
export function bank(p: Proposal): string {
  return p.data.bankId ? 'bank:' + p.data.bankId : 'cash:' + p.data.currency;
}
export function trade(ctx: PlanContext, p: Proposal, supplier: boolean): Account {
  const role = supplier ? 'supplier' : 'customer';
  const match = ctx.parties.filter((t) =>
    t.companyId === ctx.companyId && t.rfc && t.rfc.trim().toUpperCase() === p.data.rfc?.trim().toUpperCase() &&
    t.rol !== (supplier ? 'CLIENTE' : 'PROVEEDOR')
  );
  const key = p.data.thirdParty && 'party:' + role + ':' + p.data.thirdParty;
  const mapped = key && ctx.mappings.some((m) => m.company_id === ctx.companyId && m.key === key);
  if (p.data.foreign && p.kind.startsWith('purchase')) {
    const party = ctx.parties.find((t) =>
      t.id === ctx.options.thirdPartyId && t.companyId === ctx.companyId && t.rol !== 'CLIENTE'
    );
    if (!party || !party.pais?.trim() || !party.idFiscal?.trim() || !party.nombre.trim()) {
      fail('Selecciona un proveedor extranjero vigente con país e identidad fiscal.');
    }
    const account = ctx.accounts.find((a) =>
      a.companyId === ctx.companyId && a.isAffectable && a.type === 'PASIVO' &&
      a.code === party.cuentaContrapartidaCode?.trim()
    );
    if (!account) fail('Configura un auxiliar de pasivo afectable para el proveedor extranjero.');
    if (key && mapped && effectiveAccount(ctx, key).id !== account.id) {
      fail('La equivalencia de LibreCarga no coincide con el auxiliar del proveedor extranjero.');
    }
    return account;
  }
  if (key && mapped) {
    return effectiveAccount(ctx, key);
  }
  if (match.length === 1 && match[0]?.cuentaContrapartidaCode) {
    const found = ctx.accounts.find((a) =>
      a.companyId === ctx.companyId && a.isAffectable && a.code === match[0]?.cuentaContrapartidaCode
    );
    if (found) return found;
  }
  if (match.length > 1) fail('Hay varios terceros con este RFC. Asigna una equivalencia específica.');
  return effectiveAccount(ctx, ...(key ? [key] : []), 'role:' + (supplier ? 'payable' : 'receivable'));
}
export function category(ctx: PlanContext, p: Proposal, fallback: string): Account {
  return effectiveAccount(
    ctx,
    ...(p.data.category ? ['category:' + p.kind + ':' + p.data.category] : []),
    'role:' + fallback,
  );
}
export function line(
  p: Proposal,
  account: Account,
  signedCents: number,
  signedForeign?: number,
  rate?: number,
  currency?: string,
): Movement {
  return {
    accountId: account.id,
    accountCode: account.code,
    accountName: account.name,
    cargo: fromCents(Math.max(signedCents, 0)),
    abono: fromCents(Math.max(-signedCents, 0)),
    concepto: p.data.reference || p.source,
    referencia: p.data.reference || p.source,
    ...(signedForeign === undefined ? {} : {
      cargoMe: Math.max(signedForeign, 0),
      abonoMe: Math.max(-signedForeign, 0),
      tipoCambio: rate,
      monedaOrigen: currency || p.data.currency,
    }),
  };
}
