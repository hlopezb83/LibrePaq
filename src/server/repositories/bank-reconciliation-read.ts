import { db, type BankLineDbRow } from '../connection';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse, BankStatementLine } from '../../shared/types';
import { computeTrialBalance } from './trial-balance.repo';
import { ensureBankN1MatchesTable } from './bank-n1-history';
import { buildSqliteReconRows, getBankClosureBalanceSqlite, type SqliteBookRow } from './bank-reconciliation-helpers';

export function getBankReconciliation(companyId: string, accountId: string, ejercicio: number, periodo: number): BankReconciliationResponse | null {
  const trialBalance = computeTrialBalance(companyId, ejercicio, periodo);
  const account = trialBalance.find((a) => a.id === accountId);
  if (!account) return null;

  ensureBankN1MatchesTable(db);

  const statementRows = db
    .query<BankLineDbRow, [string, string, number, number, number]>(`SELECT b.*, (p.tipo || ' #' || p.folio) as matched_poliza_folio FROM bank_statement_lines b LEFT JOIN poliza_movements m ON b.matched_movement_id = m.id LEFT JOIN polizas p ON m.poliza_id = p.id WHERE b.company_id = ? AND b.account_id = ? AND (b.ejercicio < ? OR (b.ejercicio = ? AND b.periodo <= ?)) ORDER BY b.fecha ASC, b.id ASC`)
    .all(companyId, accountId, ejercicio, ejercicio, periodo);

  const allMappedLines: BankStatementLine[] = statementRows.map((r) => ({
    id: r.id, companyId: r.company_id, accountId: r.account_id, fecha: r.fecha,
    ejercicio: Number(r.ejercicio), periodo: Number(r.periodo), referencia: r.referencia, descripcion: r.descripcion,
    cargoBanco: Number(r.cargo_banco), abonoBanco: Number(r.abono_banco),
    matchedMovementId: r.matched_movement_id || null, matchedPolizaFolio: r.matched_poliza_folio || null
  }));

  const n1Rows = db
    .query<{ bank_line_id: string; movement_id: string }, [string, string, number, number, number]>(`SELECT m.bank_line_id, m.movement_id FROM bank_statement_matches m INNER JOIN bank_statement_lines b ON b.id = m.bank_line_id WHERE m.company_id = ? AND b.account_id = ? AND b.matched_movement_id IS NOT NULL AND (b.ejercicio < ? OR (b.ejercicio = ? AND b.periodo <= ?))`)
    .all(companyId, accountId, ejercicio, ejercicio, periodo);

  const matchedMovementIds = new Set<string>(allMappedLines.map((s) => s.matchedMovementId).filter((v): v is string => Boolean(v)));
  const n1MovsByLineId = new Map<string, string[]>();
  for (const r of n1Rows) {
    matchedMovementIds.add(r.movement_id);
    const list = n1MovsByLineId.get(r.bank_line_id) ?? [];
    list.push(r.movement_id);
    n1MovsByLineId.set(r.bank_line_id, list);
  }

  const bookRows = db
    .query<SqliteBookRow, [string, string, number, number, number]>(`SELECT m.id as movement_id, m.poliza_id, (p.tipo || ' #' || p.folio) as poliza_folio, p.fecha, p.ejercicio, p.periodo, m.referencia, m.concepto, m.cargo, m.abono FROM poliza_movements m INNER JOIN polizas p ON m.poliza_id = p.id WHERE p.company_id = ? AND m.account_id = ? AND (p.ejercicio < ? OR (p.ejercicio = ? AND p.periodo <= ?)) ORDER BY p.fecha ASC, p.folio ASC`)
    .all(companyId, accountId, ejercicio, ejercicio, periodo);

  const { statementLines, bookMovements } = buildSqliteReconRows({ allMappedLines, bookRows, matchedMovementIds, n1MovsByLineId, ejercicio, periodo });

  const totalDepositosBanco = fromCents(sumCents(statementLines.map((l) => l.abonoBanco)));
  const totalRetirosBanco = fromCents(sumCents(statementLines.map((l) => l.cargoBanco)));
  const saldoBancoCierre = getBankClosureBalanceSqlite(db, companyId, accountId, ejercicio, periodo);

  return {
    account,
    ejercicio,
    periodo,
    statementLines,
    bookMovements,
    summary: {
      saldoInicialLibros: account.initialBalanceComputed,
      saldoFinalLibros: account.finalBalance,
      totalDepositosBanco,
      totalRetirosBanco,
      movimientosConciliados: statementLines.filter((s) => s.matchedMovementId).length,
      movimientosPendientesBanco: statementLines.filter((s) => !s.matchedMovementId).length,
      movimientosPendientesLibros: bookMovements.filter((b) => !b.isMatched).length,
      saldoBancoCierre
    }
  };
}
