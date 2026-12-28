import type { Database } from 'bun:sqlite';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { assertPeriodOpen } from './period-locks.repo';

/** Alcance de lectura compartido por la vista previa y la limpieza transaccional. */
export function bankMatchScopeForPoliza(database: Database, polizaId: string) {
  const hasMatches = Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bank_statement_matches'").get());
  const movIds = new Set<string>(
    (database.prepare<{ id: string }, [string]>('SELECT id FROM poliza_movements WHERE poliza_id = ?').all(polizaId)).map((r) => r.id)
  );
  const lineIds = new Set<string>();
  const ph = (n: number) => Array.from({ length: n }, () => '?').join(',');
  const qIds = (sql: string, args: string[]) =>
    (database.query<{ id?: string }, string[]>(sql).all(...args)).map((r) => r.id).filter((id): id is string => typeof id === 'string' && id.length > 0);

  if (hasMatches) {
    for (const r of database.prepare<{ bank_line_id?: string; movement_id?: string }, [string]>('SELECT bank_line_id, movement_id FROM bank_statement_matches WHERE poliza_id = ?').all(polizaId)) {
      if (r.bank_line_id) lineIds.add(r.bank_line_id);
      if (r.movement_id) movIds.add(r.movement_id);
    }
  }
  let complete = false;
  for (let hop = 0; hop < 50; hop += 1) {
    const [prevL, prevM] = [lineIds.size, movIds.size];
    if (movIds.size > 0) {
      const mArr = Array.from(movIds);
      for (const id of qIds(`SELECT id FROM bank_statement_lines WHERE matched_movement_id IN (${ph(mArr.length)})`, mArr)) lineIds.add(id);
      if (hasMatches) for (const id of qIds(`SELECT bank_line_id AS id FROM bank_statement_matches WHERE movement_id IN (${ph(mArr.length)})`, mArr)) lineIds.add(id);
    }
    if (lineIds.size > 0) {
      const lArr = Array.from(lineIds);
      for (const id of qIds(`SELECT matched_movement_id AS id FROM bank_statement_lines WHERE id IN (${ph(lArr.length)}) AND matched_movement_id IS NOT NULL`, lArr)) movIds.add(id);
      if (hasMatches) for (const id of qIds(`SELECT movement_id AS id FROM bank_statement_matches WHERE bank_line_id IN (${ph(lArr.length)}) AND movement_id IS NOT NULL`, lArr)) movIds.add(id);
    }
    if (lineIds.size === prevL && movIds.size === prevM) {
      complete = true;
      break;
    }
  }
  return { lineIds, movIds, hasMatches, complete };
}

/** Valida los periodos implicados antes de retirar los enlaces de una edición o baja. */
export function clearBankMatchesForPolizaTx(database: Database, polizaId: string): void {
  const { lineIds, movIds, hasMatches } = bankMatchScopeForPoliza(database, polizaId);
  const ph = (n: number) => Array.from({ length: n }, () => '?').join(',');
  const lArr = Array.from(lineIds);
  const mArr = Array.from(movIds);
  if (lArr.length > 0) {
    for (const r of database.query<{ company_id: string; ejercicio: number; periodo: number }, string[]>(`SELECT company_id, ejercicio, periodo FROM bank_statement_lines WHERE id IN (${ph(lArr.length)})`).all(...lArr)) {
      assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
    }
  }
  if (mArr.length > 0) {
    for (const r of database.query<{ company_id: string; ejercicio: number; periodo: number }, string[]>(`SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM poliza_movements pm INNER JOIN polizas p ON p.id = pm.poliza_id WHERE pm.id IN (${ph(mArr.length)})`).all(...mArr)) {
      assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
    }
  }
  if (hasMatches) {
    if (lArr.length > 0) database.prepare(`DELETE FROM bank_statement_matches WHERE bank_line_id IN (${ph(lArr.length)})`).run(...lArr);
    if (mArr.length > 0) database.prepare(`DELETE FROM bank_statement_matches WHERE movement_id IN (${ph(mArr.length)})`).run(...mArr);
    database.prepare('DELETE FROM bank_statement_matches WHERE poliza_id = ?').run(polizaId);
  }
  if (lArr.length > 0) database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE id IN (${ph(lArr.length)})`).run(...lArr);
  if (mArr.length > 0) database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE matched_movement_id IN (${ph(mArr.length)})`).run(...mArr);
}

export function validateBankLineAmounts(
  rawCargo: unknown,
  rawAbono: unknown
): { cargo: number; abono: number } {
  const c = Number(rawCargo ?? 0);
  const a = Number(rawAbono ?? 0);
  if (!Number.isFinite(c) || !Number.isFinite(a) || c < 0 || a < 0) {
    throw new Error('Los importes bancarios de cargo y abono deben ser mayores o iguales a cero.');
  }
  const cargoCents = toCents(c);
  const abonoCents = toCents(a);
  if (cargoCents === 0 && abonoCents === 0) {
    throw new Error('Cada movimiento bancario debe tener un importe mayor a cero.');
  }
  if (cargoCents > 0 && abonoCents > 0) {
    throw new Error('Un movimiento bancario no puede tener cargo y abono simultáneos.');
  }
  return { cargo: fromCents(cargoCents), abono: fromCents(abonoCents) };
}
