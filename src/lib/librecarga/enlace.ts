import type { Mapping } from './types';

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
