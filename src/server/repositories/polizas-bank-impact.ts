import { createHash } from 'node:crypto';
import { db } from '../connection';
import { bankMatchScopeForPoliza } from './bank-match-cleanup';

type Group = {
  bank_line_id: string; movement_id: string; company_id: string; poliza_id: string; matched_amount: number;
};

/** Consulta en una sola instantánea, sin crear tablas ni cambiar la conciliación. */
export const polizaBankImpact = db.transaction((company: string, journal: string) => {
  if (!db.query('SELECT id FROM polizas WHERE id=? AND company_id=?').get(journal, company)) return null;
  const scope = bankMatchScopeForPoliza(db, journal);
  if (!scope.complete) throw Error('BANK_INCOMPLETE');
  const ids = [...scope.lineIds];
  const moves = [...scope.movIds];
  const fields = (list: string[]) => list.map(() => '?').join(',');
  const lines = ids.length ? db.query<{id: string; matched_movement_id: string | null}, string[]>(
    `SELECT id,matched_movement_id FROM bank_statement_lines
       WHERE company_id=? AND id IN (${fields(ids)}) ORDER BY id`
  ).all(company, ...ids) : [];
  const groups = scope.hasMatches && ids.length ? db.query<Group, string[]>(
    `SELECT bank_line_id,movement_id,company_id,poliza_id,matched_amount FROM bank_statement_matches
       WHERE bank_line_id IN (${fields(ids)}) ORDER BY bank_line_id,movement_id`
  ).all(...ids) : [];
  const entries = moves.length ? db.query<{id: string; poliza_id: string}, string[]>(
    `SELECT m.id,m.poliza_id FROM poliza_movements m JOIN polizas p ON p.id=m.poliza_id
       WHERE p.company_id=? AND m.id IN (${fields(moves)}) ORDER BY m.id`
  ).all(company, ...moves) : [];
  const owners = new Map(entries.map(m => [m.id, m.poliza_id]));
  if (lines.length !== ids.length || entries.length !== moves.length ||
      groups.some(g => g.company_id !== company || owners.get(g.movement_id) !== g.poliza_id)) {
    throw Error('BANK_INCOMPLETE');
  }
  // Una línea de un grupo puede apuntar también al movimiento principal.
  const grouped = new Set(groups.map(g => g.bank_line_id)).size;
  const revision = createHash('sha256').update(JSON.stringify([entries, lines, groups])).digest('hex');
  return { company, journal, individual: lines.length - grouped, grouped,
    otherJournals: new Set(entries.map(m => m.poliza_id).filter(id => id !== journal)).size, revision };
});
