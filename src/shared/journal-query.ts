import { z } from 'zod';
import type { Poliza } from './types';
import { computePolizasTotals, filterPolizas, hasPolizaCfdi, type JournalSource } from './journal-filter';

const period = z.number().int().min(1).max(13);
const kinds = ['INGRESO', 'EGRESO', 'DIARIO', 'ORDEN'] as const;
const count = z.number().int().nonnegative();
export const journalQuery = z.object({
  year: z.number().int().min(1).max(9999), month: period, from: period, to: period,
  kind: z.enum(['ALL', ...kinds]), origin: z.enum(['ALL','MANUAL','WITH_CFDI']),
  min: z.number().nullable(), max: z.number().nullable(), search: z.string(),
  target: z.object({ id: z.string(), companyId: z.string(), period }).nullable()
});
export const journalIndex = z.object({
  ids: z.array(z.string()), total: count, linked: count,
  totals: z.object({ cargos: z.number(), abonos: z.number() }),
  periods: z.record(z.string(), count), types: z.record(z.string(), count), last: z.record(z.string(), count)
});
export type JournalQuery = z.infer<typeof journalQuery>;
export type JournalIndex = z.infer<typeof journalIndex> & { first?: Poliza[] };
export type JournalReader = {
  getJournalIndex: (company: string, query: JournalQuery) => Promise<JournalIndex>;
  getJournalRows: (company: string, ids: string[]) => Promise<Poliza[]>;
};

export function journalSummary(list: JournalSource[], q: JournalQuery): JournalIndex {
  const scope = list.filter(p => p.ejercicio === q.year && p.periodo >= q.from && p.periodo <= q.to);
  const t = q.target;
  const source = t ? scope.filter(p => p.id === t.id && p.companyId === t.companyId && p.periodo === t.period) : scope;
  const filtered = filterPolizas(source, q.kind, q.origin, t ? '' : q.search, { minAmount: q.min, maxAmount: q.max });
  const result: JournalIndex = { total: scope.length, linked: scope.filter(hasPolizaCfdi).length,
    ids: filtered.map(p => p.id), totals: computePolizasTotals(filtered), periods: {}, last: {}, types: {} };
  for (const p of scope) {
    result.types[p.tipo] = (result.types[p.tipo] ?? 0) + 1;
    if (p.periodo === q.month) result.last[p.tipo] = Math.max(result.last[p.tipo] ?? 0, p.folio);
  }
  for (const p of filtered) result.periods[p.periodo] = (result.periods[p.periodo] ?? 0) + 1;
  return result;
}

export function orderJournal(company: string, ids: string[], list: Poliza[]) {
  const lookup = new Map(list.map(row => [row.id, row]));
  return ids.map(id => {
    const row = lookup.get(id);
    if (!row || row.companyId !== company) throw Error('Cambió la lista de pólizas. Actualiza el resultado.');
    return row;
  });
}
