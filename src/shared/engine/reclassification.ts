import type { ReclassifyAccountInput } from '../types/chart.types';
import { assertAccountingInvariant } from './invariants-and-math';

export function assertReclassification(input: ReclassifyAccountInput) {
  assertAccountingInvariant(
    Boolean(input.companyId && input.fromAccountId && input.toAccountId),
    'INVALID_RECLASSIFY_PAYLOAD',
    'Debes seleccionar la empresa, cuenta origen y cuenta destino.'
  );
  assertAccountingInvariant(
    input.fromAccountId !== input.toAccountId,
    'SAME_ACCOUNT_RECLASSIFY',
    'La cuenta origen y la cuenta destino deben ser distintas.'
  );
}

export function reclassificationPeriods(input: ReclassifyAccountInput) {
  const pFrom = Math.max(1, Math.min(13, input.periodFrom ?? 1));
  const pTo = Math.max(pFrom, Math.min(13, input.periodTo ?? 13));
  return { pFrom, pTo };
}
