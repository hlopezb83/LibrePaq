import type { Database } from 'bun:sqlite';
import { assertPeriodOpen } from './period-locks.repo';

const placeholders = (ids: string[]) => ids.map(() => '?').join(',');

/** Alcance de lectura compartido por la vista previa y la limpieza transaccional. */
export function bankMatchScopeForPoliza(database: Database, polizaId: string) {
  const hasMatches = Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bank_statement_matches'").get());
  const movIds = new Set<string>(
    (database.prepare<{ id: string }, [string]>('SELECT id FROM poliza_movements WHERE poliza_id = ?').all(polizaId)).map((r) => r.id)
  );
  const lineIds = new Set<string>();
  if (hasMatches) {
    for (const r of database.prepare<{ bank_line_id?: string; movement_id?: string }, [string]>('SELECT bank_line_id, movement_id FROM bank_statement_matches WHERE poliza_id = ?').all(polizaId)) {
      if (r.bank_line_id) lineIds.add(r.bank_line_id);
      if (r.movement_id) movIds.add(r.movement_id);
    }
  }
  return expandMatches(database, movIds, lineIds, hasMatches);
}

function expandMatches(database: Database, movIds: Set<string>, lineIds: Set<string>, hasMatches: boolean) {
  function addIds(target: Set<string>, sql: string, args: string[]) {
    for (const { id } of database.query<{ id?: string }, string[]>(sql).all(...args)) {
      if (typeof id === 'string' && id.length) target.add(id);
    }
  }
  let complete = false;
  for (let hop = 0; hop < 50; hop += 1) {
    const [prevL, prevM] = [lineIds.size, movIds.size];
    if (movIds.size > 0) {
      const moves = [...movIds];
      const movementSlots = placeholders(moves);
      addIds(lineIds, `SELECT id FROM bank_statement_lines WHERE matched_movement_id IN (${movementSlots})`, moves);
      if (hasMatches) addIds(lineIds, `SELECT bank_line_id AS id FROM bank_statement_matches WHERE movement_id IN (${movementSlots})`, moves);
    }
    if (lineIds.size > 0) {
      const lines = [...lineIds];
      const lineSlots = placeholders(lines);
      addIds(movIds, `SELECT matched_movement_id AS id FROM bank_statement_lines WHERE id IN (${lineSlots}) AND matched_movement_id IS NOT NULL`, lines);
      if (hasMatches) addIds(movIds, `SELECT movement_id AS id FROM bank_statement_matches WHERE bank_line_id IN (${lineSlots}) AND movement_id IS NOT NULL`, lines);
    }
    if (lineIds.size === prevL && movIds.size === prevM) {
      complete = true;
      break;
    }
  }
  return { lineIds, movIds, hasMatches, complete };
}

type PeriodRow = { company_id: string; ejercicio: number; periodo: number };

function assertOpen(database: Database, query: string, ids: string[]) {
  if (!ids.length) return;
  for (const r of database.query<PeriodRow, string[]>(query).all(...ids)) {
    assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
  }
}

function checkPeriods(database: Database, scope: ReturnType<typeof expandMatches>) {
  const lineIds = [...scope.lineIds];
  const movementIds = [...scope.movIds];
  const lineSlots = placeholders(lineIds);
  const movementSlots = placeholders(movementIds);
  assertOpen(database, `SELECT company_id, ejercicio, periodo FROM bank_statement_lines WHERE id IN (${lineSlots})`, lineIds);
  assertOpen(database, `SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM poliza_movements pm INNER JOIN polizas p ON p.id = pm.poliza_id WHERE pm.id IN (${movementSlots})`, movementIds);
  return { lineIds, movementIds, lineSlots, movementSlots };
}

/** En edición o baja se retiran también los enlaces directos a la póliza. */
export function clearBankMatchesForPolizaTx(database: Database, polizaId: string): void {
  const scope = bankMatchScopeForPoliza(database, polizaId);
  const { lineIds, movementIds, lineSlots, movementSlots } = checkPeriods(database, scope);
  if (scope.hasMatches) {
    if (lineIds.length) database.prepare(`DELETE FROM bank_statement_matches WHERE bank_line_id IN (${lineSlots})`).run(...lineIds);
    if (movementIds.length) database.prepare(`DELETE FROM bank_statement_matches WHERE movement_id IN (${movementSlots})`).run(...movementIds);
    database.prepare('DELETE FROM bank_statement_matches WHERE poliza_id = ?').run(polizaId);
  }
  if (lineIds.length) database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE id IN (${lineSlots})`).run(...lineIds);
  if (movementIds.length) database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE matched_movement_id IN (${movementSlots})`).run(...movementIds);
}

/** La reclasificación valida además los periodos de las pólizas ligadas por cruce. */
export function clearReclassifiedMatchesTx(database: Database, ids: string[]): void {
  const scope = expandMatches(database, new Set(ids), new Set(), true);
  const { lineIds, movementIds, lineSlots, movementSlots } = checkPeriods(database, scope);
  assertOpen(database, `SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM bank_statement_matches bsm INNER JOIN polizas p ON p.id = bsm.poliza_id WHERE bsm.bank_line_id IN (${lineSlots})`, lineIds);
  if (lineIds.length) {
    database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE id IN (${lineSlots})`).run(...lineIds);
    database.prepare(`DELETE FROM bank_statement_matches WHERE bank_line_id IN (${lineSlots})`).run(...lineIds);
  }
  if (movementIds.length) {
    database.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE matched_movement_id IN (${movementSlots})`).run(...movementIds);
    database.prepare(`DELETE FROM bank_statement_matches WHERE movement_id IN (${movementSlots})`).run(...movementIds);
  }
}
