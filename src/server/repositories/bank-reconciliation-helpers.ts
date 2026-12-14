import type { Database } from 'bun:sqlite';
import type { BankLineDbRow } from '../connection';
import { assertAccountingInvariant, toCents } from '../../shared/accounting-engine';
import { bankLineDedupKey, isSyntheticBankRef } from '../../shared/engine/bank-line-dedup';
import { assertPeriodOpen } from './period-locks.repo';
export { ensureBankClosuresTable, getBankClosureBalanceSqlite, upsertBankClosureBalanceSqlite } from './bank-closure-balances';
export { clearBankMatchesForPolizaTx, validateBankLineAmounts } from './bank-match-cleanup';
export { type SqliteBookRow, buildSqliteReconRows } from './bank-reconciliation-rows';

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
    .query<{ mid: string }, [string]>(
      'SELECT matched_movement_id as mid FROM bank_statement_lines WHERE company_id = ? AND matched_movement_id IS NOT NULL'
    )
    .all(companyId);
  for (const r of directRows) {
    if (r.mid) matched.add(r.mid);
  }

  const n1Rows = database
    .query<{ mid: string }, [string]>(`
      SELECT m.movement_id as mid
      FROM bank_statement_matches m
      INNER JOIN bank_statement_lines b ON b.id = m.bank_line_id
      WHERE m.company_id = ? AND b.matched_movement_id IS NOT NULL
    `)
    .all(companyId);
  for (const r of n1Rows) {
    if (r.mid) matched.add(r.mid);
  }
  return matched;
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
