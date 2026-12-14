import type { CxcCxpAgingBucket, CxcCxpDocumentRow } from '../types';
import { fromCents, sumCents, toCents } from './invariants-and-math';

export interface CxcCxpPartyStatementGroup {
  rfc: string;
  nombre: string;
  docCount: number;
  maxDaysPast: number;
  totalOriginalMxn: number;
  totalPagadoMxn: number;
  saldoInsolutoMxn: number;
  buckets: Record<CxcCxpAgingBucket, number>;
  documents: CxcCxpDocumentRow[];
}

export function groupCxcCxpByCounterparty(
  items: readonly CxcCxpDocumentRow[]
): CxcCxpPartyStatementGroup[] {
  const byParty = new Map<string, CxcCxpDocumentRow[]>();
  for (const row of items) {
    const rfcClean = row.rfc.trim().toUpperCase() || 'XAXX010101000';
    const isForeign = rfcClean === 'XEXX010101000' || rfcClean.startsWith('XEXX');
    const key = isForeign ? `${rfcClean}::${row.nombre.trim().toUpperCase()}` : rfcClean;
    const list = byParty.get(key) ?? [];
    list.push(row);
    byParty.set(key, list);
  }
  const groups: CxcCxpPartyStatementGroup[] = [];
  for (const docs of byParty.values()) {
    const bucketsCents: Record<CxcCxpAgingBucket, number> = { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 };
    let maxDaysPast = 0;
    for (const d of docs) {
      bucketsCents[d.bucket] += toCents(d.saldoInsolutoMxn);
      if (d.daysPast > maxDaysPast) maxDaysPast = d.daysPast;
    }
    const sortedDocs = [...docs].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const rfc = sortedDocs[0]?.rfc.trim().toUpperCase() || 'XAXX010101000';
    groups.push({
      rfc,
      nombre: sortedDocs[0]?.nombre ?? rfc,
      docCount: sortedDocs.length,
      maxDaysPast,
      totalOriginalMxn: fromCents(sumCents(sortedDocs.map((d) => d.totalOriginalMxn))),
      totalPagadoMxn: fromCents(sumCents(sortedDocs.map((d) => d.totalPagadoMxn))),
      saldoInsolutoMxn: fromCents(sumCents(sortedDocs.map((d) => d.saldoInsolutoMxn))),
      buckets: {
        '0_30': fromCents(bucketsCents['0_30']),
        '31_60': fromCents(bucketsCents['31_60']),
        '61_90': fromCents(bucketsCents['61_90']),
        '90_PLUS': fromCents(bucketsCents['90_PLUS'])
      },
      documents: sortedDocs
    });
  }
  return groups.sort((a, b) => b.saldoInsolutoMxn - a.saldoInsolutoMxn || b.maxDaysPast - a.maxDaysPast);
}
