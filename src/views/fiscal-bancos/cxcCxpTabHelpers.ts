import { parseCalendarDate } from '../../shared/date-utils';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance, CxcCxpAgingBucket, Poliza } from '../../shared/types';
import type { BucketMeta } from './CxcCxpTable';

export const CXC_CXP_BUCKET_META: readonly BucketMeta[] = [
  { key: '0_30', label: '0–30 días', tone: 'emerald', badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
  { key: '31_60', label: '31–60 días', tone: 'amber', badgeClass: 'bg-amber-50 text-amber-900 border-amber-200' },
  { key: '61_90', label: '61–90 días', tone: 'orange', badgeClass: 'bg-orange-50 text-orange-950 border-orange-300' },
  { key: '90_PLUS', label: '+90 días', tone: 'red', badgeClass: 'bg-red-50 text-red-900 border-red-300' }
];

export const CXC_CXP_BUCKET_LABELS = Object.fromEntries(
  CXC_CXP_BUCKET_META.map((b) => [b.key, b.label])
) as Record<CxcCxpAgingBucket, string>;

/**
 * Ajusta los saldos de cuentas 105* (Clientes) y 201* (Proveedores) de una balanza
 * descontando movimientos posteriores a `asOfIso` para alinear el Amarre con la fecha de corte.
 */
export function alignTrialBalanceToAsOfDate(
  trialBalance: readonly AccountWithBalance[],
  polizas: readonly Poliza[],
  asOfIso: string
): AccountWithBalance[] {
  const cutoff = parseCalendarDate(asOfIso).isoDate;
  const futurePolizas = polizas.filter((p) => parseCalendarDate(p.fecha).isoDate > cutoff);
  if (futurePolizas.length === 0) return [...trialBalance];

  const deltaByAccId = new Map<string, { cargoCents: number; abonoCents: number }>();
  for (const pol of futurePolizas) {
    for (const mov of pol.movements) {
      if (!mov.accountCode.startsWith('105') && !mov.accountCode.startsWith('201')) continue;
      const cur = deltaByAccId.get(mov.accountId) ?? { cargoCents: 0, abonoCents: 0 };
      cur.cargoCents += toCents(mov.cargo);
      cur.abonoCents += toCents(mov.abono);
      deltaByAccId.set(mov.accountId, cur);
    }
  }
  if (deltaByAccId.size === 0) return [...trialBalance];

  return trialBalance.map((acc) => {
    const delta = deltaByAccId.get(acc.id);
    if (!delta) return acc;
    const netDeltaCents =
      acc.nature === 'DEUDORA'
        ? delta.cargoCents - delta.abonoCents
        : delta.abonoCents - delta.cargoCents;
    return {
      ...acc,
      periodCharges: fromCents(Math.max(0, toCents(acc.periodCharges) - delta.cargoCents)),
      periodCredits: fromCents(Math.max(0, toCents(acc.periodCredits) - delta.abonoCents)),
      finalBalance: fromCents(toCents(acc.finalBalance) - netDeltaCents)
    };
  });
}
