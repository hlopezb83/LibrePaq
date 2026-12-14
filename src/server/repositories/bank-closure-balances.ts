import type { Database } from 'bun:sqlite';
import { ensureDatabaseSchemaOnce } from '../db-ddl';
import { assertPeriodOpen } from './period-locks.repo';

export function ensureBankClosuresTable(database: Database): void {
  ensureDatabaseSchemaOnce(database);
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
