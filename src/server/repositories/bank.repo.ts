import { db, type BankLineDbRow } from '../connection';
import { findBankReconciliationMatches } from '../../shared/engine/bank-reconciliation.engine';
import { parseCalendarDate } from '../../shared/date-utils';
import type { BankReconciliationResponse, Company } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { ensureBankN1MatchesTable } from './bank-n1-history';
import { collectAllMatchedMovementIdsSqlite, executeManualBankMatchSqlite } from './bank-reconciliation-helpers';
export { addBankStatementLinesTransaction } from './bank-statement-import';
import { getBankReconciliation } from './bank-reconciliation-read';
export { getBankReconciliation } from './bank-reconciliation-read';

export function autoMatchBankLinesTransaction(
  company: Company,
  accountId: string,
  year?: number,
  period?: number
): { matchedCount: number; reconciliation: BankReconciliationResponse | null } | null {
  const effectiveYear = year || company.currentYear;
  const effectivePeriod = period || company.currentPeriod;
  assertPeriodOpen(company.id, effectiveYear, effectivePeriod);
  ensureBankN1MatchesTable(db);
  const current = getBankReconciliation(company.id, accountId, effectiveYear, effectivePeriod);
  if (!current) return null;

  const lockRows = db
    .query<{ ejercicio: number; periodo: number }, [string]>('SELECT ejercicio, periodo FROM period_locks WHERE company_id = ? AND is_locked = 1')
    .all(company.id);
  const lockedPeriods = new Set(lockRows.map((r) => `${Number(r.ejercicio)}:${Number(r.periodo)}`));
  const isPeriodLocked = (y: number, p: number) => lockedPeriods.has(`${y}:${p}`);

  const polizaIds = Array.from(new Set(current.bookMovements.map((b) => b.polizaId).filter(Boolean)));
  const polizaPeriodMap = new Map<string, { ejercicio: number; periodo: number }>();
  if (polizaIds.length > 0) {
    const ph = polizaIds.map(() => '?').join(',');
    for (const p of db
      .query<{ id: string; ejercicio: number; periodo: number }, string[]>(`SELECT id, ejercicio, periodo FROM polizas WHERE id IN (${ph})`)
      .all(...polizaIds)) {
      polizaPeriodMap.set(p.id, { ejercicio: Number(p.ejercicio), periodo: Number(p.periodo) });
    }
  }
  const globallyMatchedIds = collectAllMatchedMovementIdsSqlite(db, company.id);
  const availableBooks = current.bookMovements
    .filter((b) => {
      const pInfo = polizaPeriodMap.get(b.polizaId);
      const fallback = parseCalendarDate(b.fecha, effectiveYear, effectivePeriod);
      return !isPeriodLocked(pInfo?.ejercicio ?? fallback.year, pInfo?.periodo ?? fallback.month);
    })
    .map((bm) => ({
      ...bm,
      isMatched: bm.isMatched || globallyMatchedIds.has(bm.movementId)
    }));
  const openStatementLines = current.statementLines.filter((l) => {
    const fallback = parseCalendarDate(l.fecha, effectiveYear, effectivePeriod);
    return !isPeriodLocked(l.ejercicio || fallback.year, l.periodo || fallback.month);
  });

  const pairs = findBankReconciliationMatches(openStatementLines, availableBooks);
  const updateStmt = db.prepare(
    'UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ? AND matched_movement_id IS NULL'
  );

  let applied = 0;
  const tx = db.transaction(() => {
    for (const pair of pairs) {
      if (globallyMatchedIds.has(pair.movementId)) continue;
      const res = updateStmt.run(pair.movementId, pair.statementLineId);
      if (res.changes > 0) {
        globallyMatchedIds.add(pair.movementId);
        applied += 1;
      }
    }
  });

  tx();
  return {
    matchedCount: applied,
    reconciliation: getBankReconciliation(company.id, accountId, effectiveYear, effectivePeriod)
  };
}

export function manualMatchBankLineTransaction(
  lineId: string,
  movementId: string
): { matched: boolean; reconciliation: BankReconciliationResponse | null } {
  ensureBankN1MatchesTable(db);
  const { companyId, accountId, lineYear, linePeriod } = executeManualBankMatchSqlite(
    db,
    lineId,
    movementId
  );
  return {
    matched: true,
    reconciliation: getBankReconciliation(companyId, accountId, lineYear, linePeriod)
  };
}

function unmatchBankLineGroupInTx(companyId: string, lineId: string): void {
  const lineIds = new Set<string>([lineId]);
  const movIds = new Set<string>();
  const ph = (n: number) => Array.from({ length: n }, () => '?').join(',');
  const qIds = (sql: string, args: string[]) =>
    (db.query<{ id?: string }, string[]>(sql).all(...args)).map((r) => r.id).filter((id): id is string => typeof id === 'string' && id.length > 0);

  for (let hop = 0; hop < 50; hop += 1) {
    const [prevL, prevM] = [lineIds.size, movIds.size];
    const lArr = Array.from(lineIds);
    const phL = ph(lArr.length);
    for (const id of qIds(`SELECT matched_movement_id AS id FROM bank_statement_lines WHERE company_id = ? AND id IN (${phL}) AND matched_movement_id IS NOT NULL`, [companyId, ...lArr])) movIds.add(id);
    for (const id of qIds(`SELECT movement_id AS id FROM bank_statement_matches WHERE company_id = ? AND bank_line_id IN (${phL}) AND movement_id IS NOT NULL`, [companyId, ...lArr])) movIds.add(id);
    if (movIds.size > 0) {
      const mArr = Array.from(movIds);
      const phM = ph(mArr.length);
      for (const id of qIds(`SELECT id FROM bank_statement_lines WHERE company_id = ? AND matched_movement_id IN (${phM})`, [companyId, ...mArr])) lineIds.add(id);
      for (const id of qIds(`SELECT bank_line_id AS id FROM bank_statement_matches WHERE company_id = ? AND movement_id IN (${phM})`, [companyId, ...mArr])) lineIds.add(id);
    }
    if (lineIds.size === prevL && movIds.size === prevM) break;
  }

  const allLineIds = Array.from(lineIds);
  const allMovIds = Array.from(movIds);
  for (const r of db.query<{ ejercicio: number; periodo: number }, [string, ...string[]]>(`SELECT ejercicio, periodo FROM bank_statement_lines WHERE company_id = ? AND id IN (${ph(allLineIds.length)})`).all(companyId, ...allLineIds)) {
    assertPeriodOpen(companyId, Number(r.ejercicio), Number(r.periodo));
  }
  if (allMovIds.length > 0) {
    for (const r of db.query<{ ejercicio: number; periodo: number }, [string, ...string[]]>(`SELECT DISTINCT p.ejercicio, p.periodo FROM poliza_movements pm INNER JOIN polizas p ON p.id = pm.poliza_id WHERE p.company_id = ? AND pm.id IN (${ph(allMovIds.length)})`).all(companyId, ...allMovIds)) {
      assertPeriodOpen(companyId, Number(r.ejercicio), Number(r.periodo));
    }
    db.prepare(`DELETE FROM bank_statement_matches WHERE company_id = ? AND movement_id IN (${ph(allMovIds.length)})`).run(companyId, ...allMovIds);
  }
  db.prepare(`DELETE FROM bank_statement_matches WHERE company_id = ? AND bank_line_id IN (${ph(allLineIds.length)})`).run(companyId, ...allLineIds);
  db.prepare(`UPDATE bank_statement_lines SET matched_movement_id = NULL WHERE company_id = ? AND id IN (${ph(allLineIds.length)})`).run(companyId, ...allLineIds);
}

export function unmatchBankLineTransaction(
  lineId: string,
  actor?: { userId?: string | null; userEmail?: string | null }
): {
  found: boolean;
  reconciliation?: BankReconciliationResponse | null;
} {
  const bLine = db.query('SELECT * FROM bank_statement_lines WHERE id = ?').get(lineId) as BankLineDbRow | null;
  if (!bLine) return { found: false };

  const companyId = bLine.company_id;
  assertPeriodOpen(companyId, Number(bLine.ejercicio), Number(bLine.periodo));
  ensureBankN1MatchesTable(db);
  db.transaction(() => {
    unmatchBankLineGroupInTx(companyId, lineId);
  })();
  const company = getCompanyById(companyId, actor?.userId, actor?.userEmail);
  if (!company) return { found: true, reconciliation: null };
  // P2-07: la conciliación se recalcula en el periodo de la línea (paridad con Supabase), no en el actual de la empresa.
  return {
    found: true,
    reconciliation: getBankReconciliation(company.id, bLine.account_id, Number(bLine.ejercicio) || company.currentYear, Number(bLine.periodo) || company.currentPeriod)
  };
}

export function deleteBankStatementLineTransaction(lineId: string): {
  deleted: boolean;
  reconciliation?: BankReconciliationResponse | null;
} {
  const bLine = db.query('SELECT * FROM bank_statement_lines WHERE id = ?').get(lineId) as BankLineDbRow | null;
  if (!bLine) return { deleted: false };

  const companyId = bLine.company_id;
  const lineYear = Number(bLine.ejercicio);
  const linePeriod = Number(bLine.periodo);
  assertPeriodOpen(companyId, lineYear, linePeriod);
  ensureBankN1MatchesTable(db);
  db.transaction(() => {
    unmatchBankLineGroupInTx(companyId, lineId);
    db.prepare('DELETE FROM bank_statement_matches WHERE company_id = ? AND bank_line_id = ?').run(companyId, lineId);
    db.prepare('DELETE FROM bank_statement_lines WHERE id = ? AND company_id = ?').run(lineId, companyId);
  })();

  return {
    deleted: true,
    reconciliation: getBankReconciliation(companyId, bLine.account_id, lineYear, linePeriod)
  };
}
