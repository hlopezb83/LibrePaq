import { db } from '../connection';
import { getPolizas } from './polizas-read';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { JournalSource } from '../../shared/journal-filter';
import { journalSummary, orderJournal, type JournalQuery } from '../../shared/journal-query';

type Header = Omit<JournalSource, 'totalCargos' | 'totalAbonos' | 'movements'>;
type Amounts = { id: string; cargo: number; abono: number; uuid: string | null };
type Params = [string, number, number, number];

export function readJournalIndex(company: string, q: JournalQuery) {
  if (q.from === q.to && !db.query<{ id: string }, [string, number, number]>(
    'SELECT id FROM polizas WHERE company_id=? AND ejercicio=? AND periodo=? LIMIT 1 OFFSET 50'
  ).get(company, q.year, q.from)) {
    const rows = getPolizas(company, q.year, q.from);
    const index = journalSummary(rows, q);
    return { ...index, first: orderJournal(company, index.ids, rows) };
  }
  return journalSummary(journalRows(company, q), q);
}

// La búsqueda libre requiere las descripciones de cada movimiento. Para el resto
// sólo hace falta conocer sus importes y si hay un comprobante relacionado.
function journalRows(company: string, q: JournalQuery): JournalSource[] {
  if (q.search.trim()) return getPolizas(company, q.year, q.from === q.to ? q.from : undefined);
  const where = ' WHERE p.company_id=? AND p.ejercicio=? AND p.periodo BETWEEN ? AND ?';
  const params: Params = [company, q.year, q.from, q.to];
  const entries = new Map<string, JournalSource>();
  const header = db.query<Header, Params>(`
    SELECT p.id, p.company_id companyId, p.ejercicio, p.periodo, p.tipo, p.folio, p.fecha,
           p.concepto, p.cfdi_uuid cfdiUuid FROM polizas p ${where}`);
  for (const p of header.iterate(...params)) {
    entries.set(p.id, { ...p, movements: [], totalCargos: 0, totalAbonos: 0 });
  }
  const links = db.query<{id:string; uuid:string}, Params>(`
    SELECT p.id,c.cfdi_uuid uuid FROM poliza_cfdis c JOIN polizas p ON p.id=c.poliza_id ${where}`);
  for (const link of links.iterate(...params)) {
    const p = entries.get(link.id);
    if (p && !p.cfdiUuid && link.uuid?.trim()) p.cfdiUuid = link.uuid;
  }
  const amounts = db.query<Amounts, Params>(`
    SELECT p.id,m.cargo,m.abono,m.cfdi_uuid uuid
    FROM poliza_movements m JOIN polizas p ON p.id=m.poliza_id ${where}`);
  for (const row of amounts.iterate(...params)) {
    const p = entries.get(row.id);
    if (!p) continue;
    if (!p.cfdiUuid && row.uuid) p.cfdiUuid = row.uuid;
    p.totalCargos += toCents(row.cargo);
    p.totalAbonos += toCents(row.abono);
  }
  const list = [...entries.values()];
  for (const p of list) {
    p.totalCargos = fromCents(p.totalCargos);
    p.totalAbonos = fromCents(p.totalAbonos);
  }
  return list;
}
