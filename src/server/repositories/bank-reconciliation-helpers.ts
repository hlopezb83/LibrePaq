import type { Database } from 'bun:sqlite';
import type { BankLineDbRow } from '../connection';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/accounting-engine';
import { bankLineDedupKey, isOnOrBeforeCutoff, isSyntheticBankRef } from '../../shared/engine/bank-line-dedup';
import type { BankReconciliationResponse, BankStatementLine } from '../../shared/types';
import { assertPeriodOpen } from './period-locks.repo';

export { bankLineDedupKey, isSyntheticBankRef };

export function isCompatibleBankMovementSign(params: {
  cargoBanco: number;
  abonoBanco: number;
  cargoContable: number;
  abonoContable: number;
}): { compatible: boolean; direction: 'DEPOSIT' | 'WITHDRAWAL' | null; bankAmountCents: number; bookAmountCents: number } {
  const bankCargoCents = toCents(params.cargoBanco);
  const bankAbonoCents = toCents(params.abonoBanco);
  const bookCargoCents = toCents(params.cargoContable);
  const bookAbonoCents = toCents(params.abonoContable);

  if (bankAbonoCents > 0 && bankCargoCents === 0) {
    return {
      compatible: bookCargoCents > 0 && bookAbonoCents === 0,
      direction: 'DEPOSIT',
      bankAmountCents: bankAbonoCents,
      bookAmountCents: bookCargoCents
    };
  }
  if (bankCargoCents > 0 && bankAbonoCents === 0) {
    return {
      compatible: bookAbonoCents > 0 && bookCargoCents === 0,
      direction: 'WITHDRAWAL',
      bankAmountCents: bankCargoCents,
      bookAmountCents: bookAbonoCents
    };
  }
  return { compatible: false, direction: null, bankAmountCents: 0, bookAmountCents: 0 };
}

export function collectAllMatchedMovementIdsSqlite(database: Database, companyId: string): Set<string> {
  const matched = new Set<string>();
  const directRows = database
    .query(
      'SELECT matched_movement_id as mid FROM bank_statement_lines WHERE company_id = ? AND matched_movement_id IS NOT NULL'
    )
    .all(companyId) as Array<{ mid: string }>;
  for (const r of directRows) {
    if (r.mid) matched.add(r.mid);
  }

  const n1Rows = database
    .query(`
      SELECT m.movement_id as mid
      FROM bank_statement_matches m
      INNER JOIN bank_statement_lines b ON b.id = m.bank_line_id
      WHERE m.company_id = ? AND b.matched_movement_id IS NOT NULL
    `)
    .all(companyId) as Array<{ mid: string }>;
  for (const r of n1Rows) {
    if (r.mid) matched.add(r.mid);
  }
  return matched;
}

export interface SqliteBookRow {
  movement_id: string;
  poliza_id: string;
  poliza_folio: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
}

export function buildSqliteReconRows(params: {
  allMappedLines: BankStatementLine[];
  bookRows: readonly SqliteBookRow[];
  matchedMovementIds: ReadonlySet<string>;
  n1MovsByLineId: ReadonlyMap<string, string[]>;
  ejercicio: number;
  periodo: number;
}): {
  statementLines: BankStatementLine[];
  bookMovements: BankReconciliationResponse['bookMovements'];
} {
  const { matchedMovementIds, n1MovsByLineId, ejercicio, periodo } = params;
  // P1-07: corte histórico `<= (ejercicio, periodo)`; nunca solo igualdad de periodo.
  const allMappedLines = params.allMappedLines.filter((l) => isOnOrBeforeCutoff(l.ejercicio, l.periodo, ejercicio, periodo));
  const bookRows = params.bookRows.filter((b) =>
    isOnOrBeforeCutoff(Number(b.ejercicio), Number(b.periodo), ejercicio, periodo)
  );
  const isCurrent = (y: number, p: number) => y === ejercicio && p === periodo;
  const currentPeriodMovIds = new Set(
    bookRows.filter((b) => isCurrent(Number(b.ejercicio), Number(b.periodo))).map((b) => b.movement_id)
  );

  const statementLines = allMappedLines.filter(
    (l) =>
      isCurrent(l.ejercicio, l.periodo) ||
      !l.matchedMovementId ||
      currentPeriodMovIds.has(l.matchedMovementId) ||
      (n1MovsByLineId.get(l.id) ?? []).some((mid) => currentPeriodMovIds.has(mid))
  );

  const matchedInCurrentLineMovIds = new Set<string>();
  for (const l of statementLines) {
    if (!isCurrent(l.ejercicio, l.periodo) || !l.matchedMovementId) continue;
    matchedInCurrentLineMovIds.add(l.matchedMovementId);
    for (const mid of n1MovsByLineId.get(l.id) ?? []) matchedInCurrentLineMovIds.add(mid);
  }

  const bookMovements: BankReconciliationResponse['bookMovements'] = [];
  for (const b of bookRows) {
    const inCurrent = isCurrent(Number(b.ejercicio), Number(b.periodo));
    const isMatched = matchedMovementIds.has(b.movement_id);
    if (!inCurrent && isMatched && !matchedInCurrentLineMovIds.has(b.movement_id)) continue;
    bookMovements.push({
      movementId: b.movement_id,
      polizaId: b.poliza_id,
      polizaFolio: b.poliza_folio,
      fecha: b.fecha,
      referencia: b.referencia,
      concepto: b.concepto,
      cargoContable: Number(b.cargo),
      abonoContable: Number(b.abono),
      isMatched
    });
  }
  return { statementLines, bookMovements };
}

export function executeManualBankMatchSqlite(
  database: Database,
  lineId: string,
  movementId: string
): { companyId: string; accountId: string; lineYear: number; linePeriod: number } {
  const bLine = database.query('SELECT * FROM bank_statement_lines WHERE id = ?').get(lineId) as BankLineDbRow | null;
  assertAccountingInvariant(bLine !== null, 'BANK_LINE_NOT_FOUND', 'Movimiento bancario no encontrado.');
  assertAccountingInvariant(!bLine.matched_movement_id, 'ALREADY_MATCHED', 'La línea bancaria ya está conciliada.');

  const lineYear = Number(bLine.ejercicio);
  const linePeriod = Number(bLine.periodo);
  assertPeriodOpen(bLine.company_id, lineYear, linePeriod);

  const globallyMatchedIds = collectAllMatchedMovementIdsSqlite(database, bLine.company_id);
  assertAccountingInvariant(
    !globallyMatchedIds.has(movementId),
    'MOVEMENT_ALREADY_MATCHED',
    'Este movimiento contable ya está conciliado con otra línea bancaria.'
  );

  const movRow = database
    .query(`
      SELECT m.id, m.account_id, m.cargo, m.abono, p.company_id, p.ejercicio, p.periodo
      FROM poliza_movements m
      INNER JOIN polizas p ON p.id = m.poliza_id
      WHERE m.id = ?
    `)
    .get(movementId) as {
      id: string; account_id: string; cargo: number; abono: number;
      company_id: string; ejercicio: number; periodo: number;
    } | null;

  assertAccountingInvariant(
    movRow !== null && movRow.company_id === bLine.company_id,
    'MOVEMENT_NOT_FOUND',
    'El movimiento contable no existe o no pertenece a la empresa activa.'
  );
  assertPeriodOpen(bLine.company_id, Number(movRow.ejercicio), Number(movRow.periodo));
  assertAccountingInvariant(
    movRow.account_id === bLine.account_id,
    'BANK_ACCOUNT_MISMATCH',
    'El movimiento contable no pertenece a la cuenta bancaria seleccionada.'
  );

  const signCheck = isCompatibleBankMovementSign({
    cargoBanco: Number(bLine.cargo_banco),
    abonoBanco: Number(bLine.abono_banco),
    cargoContable: Number(movRow.cargo),
    abonoContable: Number(movRow.abono)
  });
  assertAccountingInvariant(
    signCheck.compatible,
    'INCOMPATIBLE_BANK_SIGN',
    'El signo del movimiento contable no corresponde con el cargo/abono bancario.'
  );
  assertAccountingInvariant(
    Math.abs(signCheck.bankAmountCents - signCheck.bookAmountCents) <= 5,
    'BANK_AMOUNT_MISMATCH',
    'El importe bancario y el movimiento contable deben coincidir (tolerancia ±$0.05).'
  );

  database
    .prepare('UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ? AND matched_movement_id IS NULL')
    .run(movementId, lineId);

  return { companyId: bLine.company_id, accountId: bLine.account_id, lineYear, linePeriod };
}

export function ensureBankClosuresTable(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS bank_reconciliation_closures (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL,
      ejercicio INTEGER NOT NULL,
      periodo INTEGER NOT NULL,
      saldo_banco_cierre REAL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, account_id, ejercicio, periodo)
    );
  `);
}

export function getBankClosureBalanceSqlite(
  database: Database,
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number
): number | null {
  ensureBankClosuresTable(database);
  const row = database
    .query(
      'SELECT saldo_banco_cierre FROM bank_reconciliation_closures WHERE company_id = ? AND account_id = ? AND ejercicio = ? AND periodo = ?'
    )
    .get(companyId, accountId, ejercicio, periodo) as { saldo_banco_cierre: number | null } | null;
  if (!row || row.saldo_banco_cierre == null) return null;
  const n = Number(row.saldo_banco_cierre);
  return Number.isFinite(n) ? n : null;
}

export function upsertBankClosureBalanceSqlite(
  database: Database,
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number,
  saldoBancoCierre: number | null
): void {
  ensureBankClosuresTable(database);
  assertPeriodOpen(companyId, ejercicio, periodo);
  if (saldoBancoCierre === null) {
    database
      .prepare(
        'DELETE FROM bank_reconciliation_closures WHERE company_id = ? AND account_id = ? AND ejercicio = ? AND periodo = ?'
      )
      .run(companyId, accountId, ejercicio, periodo);
    return;
  }
  database
    .prepare(`
      INSERT INTO bank_reconciliation_closures (
        id, company_id, account_id, ejercicio, periodo, saldo_banco_cierre, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(company_id, account_id, ejercicio, periodo) DO UPDATE SET
        saldo_banco_cierre = excluded.saldo_banco_cierre,
        updated_at = excluded.updated_at
    `)
    .run(
      `bclose_${companyId}_${accountId}_${ejercicio}_${periodo}`,
      companyId,
      accountId,
      ejercicio,
      periodo,
      saldoBancoCierre,
      new Date().toISOString()
    );
}

/**
 * Recorre la componente conexa completa (bank_statement_lines <-> bank_statement_matches)
 * vinculada a `polizaId`, valida candados de todas las líneas bancarias y pólizas tocadas,
 * y limpia los enlaces antes de modificar o borrar la póliza.
 */
export function clearBankMatchesForPolizaTx(database: Database, polizaId: string): void {
  const hasMatches = Boolean(database.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bank_statement_matches'").get());
  const movIds = new Set<string>(
    (database.prepare('SELECT id FROM poliza_movements WHERE poliza_id = ?').all(polizaId) as Array<{ id: string }>).map((r) => r.id)
  );
  const lineIds = new Set<string>();
  const ph = (n: number) => Array.from({ length: n }, () => '?').join(',');
  const qIds = (sql: string, args: string[]) =>
    (database.query(sql).all(...args) as Array<{ id?: string }>).map((r) => r.id).filter(Boolean) as string[];

  if (hasMatches) {
    for (const r of database.prepare('SELECT bank_line_id, movement_id FROM bank_statement_matches WHERE poliza_id = ?').all(polizaId) as Array<{ bank_line_id?: string; movement_id?: string }>) {
      if (r.bank_line_id) lineIds.add(r.bank_line_id);
      if (r.movement_id) movIds.add(r.movement_id);
    }
  }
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
    if (lineIds.size === prevL && movIds.size === prevM) break;
  }

  const lArr = Array.from(lineIds);
  const mArr = Array.from(movIds);
  if (lArr.length > 0) {
    for (const r of database.query(`SELECT company_id, ejercicio, periodo FROM bank_statement_lines WHERE id IN (${ph(lArr.length)})`).all(...lArr) as Array<{ company_id: string; ejercicio: number; periodo: number }>) {
      assertPeriodOpen(r.company_id, Number(r.ejercicio), Number(r.periodo));
    }
  }
  if (mArr.length > 0) {
    for (const r of database.query(`SELECT DISTINCT p.company_id, p.ejercicio, p.periodo FROM poliza_movements pm INNER JOIN polizas p ON p.id = pm.poliza_id WHERE pm.id IN (${ph(mArr.length)})`).all(...mArr) as Array<{ company_id: string; ejercicio: number; periodo: number }>) {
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
