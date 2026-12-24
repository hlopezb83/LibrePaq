import { db, mapAccountRow, type AccountDbRow } from '../connection';
import { seedAccountsForCompanyOnDb } from '../seed-data';
import { assertPeriodOpen } from './period-locks.repo';
import type { Account, AccountNature, AccountType } from '../../shared/types';
import { batchImportAccountsCatalogHelper } from './accounts-catalog-replace';

export function seedAccountsForCompany(companyId: string, scale = 1): Map<string, string> {
  return seedAccountsForCompanyOnDb(db, companyId, scale);
}

export function assertNoLockedPeriodsSqlite(companyId: string): void {
  const lockedRow = db
    .query(
      'SELECT ejercicio, periodo FROM period_locks WHERE company_id = ? AND is_locked = 1 ORDER BY ejercicio ASC, periodo ASC LIMIT 1'
    )
    .get(companyId) as { ejercicio: number; periodo: number } | null;
  if (lockedRow) {
    assertPeriodOpen(companyId, Number(lockedRow.ejercicio), Number(lockedRow.periodo));
  }
}

export function getAccounts(companyId: string): Account[] {
  const rows = db
    .query<AccountDbRow & { explicit_choice: number }, [string]>(`
      SELECT a.*, b.company_id IS NOT NULL AS explicit_choice
      FROM accounts a LEFT JOIN local_bank_choice b ON b.company_id = a.company_id
      WHERE a.company_id = ? ORDER BY a.code ASC`)
    .all(companyId);
  return rows.map(row => row.explicit_choice ? { ...mapAccountRow(row), bankChoiceRequired: true } : mapAccountRow(row));
}

export function batchImportAccountsCatalog(
  companyId: string,
  rows: ReadonlyArray<{
    code: string;
    name: string;
    parentCode?: string | null;
    type?: AccountType;
    nature?: AccountNature;
    level?: number;
    satGroupCode?: string;
    isAffectable?: boolean;
    currency?: 'MXN' | 'USD';
    initialBalance?: number;
  }>
): { importedCount: number; updatedCount: number } {
  return batchImportAccountsCatalogHelper(companyId, getAccounts(companyId), rows);
}
