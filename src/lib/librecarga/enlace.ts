import type { Mapping, Movement, PlanContext, Proposal } from './types';
import { fail } from './cuentas';
import type { Account } from '../../shared/types';

export const incompatibleClearing =
  'La cuenta de enlace PUE debe ser distinta de bancos y caja. Elige una cuenta de tránsito.';

export function clearingConflict(
  company: string,
  key: string,
  account: { id: string; code: string },
  mappings: Mapping[],
) {
  const clearing = /^clearing:(payment|receipt)$/;
  const money = /^(bank|cash):/;
  if (!clearing.test(key) && !money.test(key)) return false;
  if (clearing.test(key) && /^(101|102)/.test(account.code)) return true;
  const opposite = clearing.test(key) ? money : clearing;
  return mappings.some((m) =>
    m.company_id === company && m.account_id === account.id && opposite.test(m.key)
  );
}

export function treasuryConflict(company: string, key: string, account: Account, mappings: Mapping[]) {
  if (!/^(bank|cash):/.test(key)) return;
  const bank = key.startsWith('bank:');
  const code = bank ? /^102([.-]|$)/ : /^101([.-]|$)/;
  if (!code.test(account.code) || account.type !== 'ACTIVO' || !account.isAffectable || account.companyId !== company) {
    return bank ? 'Elige un auxiliar bancario afectable del grupo 102.' :
      'Elige una cuenta de caja afectable del grupo 101.';
  }
  if (clearingConflict(company, key, account, mappings)) return incompatibleClearing;
  const shared = mappings.find(m => m.company_id === company && m.account_id === account.id &&
    /^(bank|cash):/.test(m.key) && m.key !== key);
  if (shared) return 'El auxiliar ' + account.code + ' ya está asignado a ' + shared.key + '. Elige otro auxiliar.';
  return undefined;
}

// Una equivalencia de cartera, IVA, comisión o diferencia cambiaria jamás debe mover efectivo.
export function checkCashLines(p: Proposal, ctx: PlanContext, rows: Movement[]) {
  const money = new Set(ctx.mappings.filter(m =>
    m.company_id === ctx.companyId && /^(bank|cash):/.test(m.key)).map(m => m.account_id));
  const bankCount = rows.filter(m => money.has(m.accountId) || /^10[12]([.-]|$)/.test(m.accountCode)).length;
  const expected = p.data.opening ? Number(p.source.startsWith('opening:'))
    : p.kind === 'transfer' ? 2 + Number(!!p.data.fee)
    : p.kind === 'commission_payment' ? Number(!p.data.bankId)
    : Number(['receipt', 'payment', 'advance', 'advance_refund'].includes(p.kind));
  if (bankCount !== expected) fail('Las equivalencias producirían movimientos indebidos en banco o caja.');
}
