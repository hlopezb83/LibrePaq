import type { CatalogImportRow } from '../../shared/types/chart.types';
import { db, mapAccountRow, type AccountDbRow } from '../connection';
import { seedAccountsForCompanyOnDb } from '../seed-data';
import type { Account } from '../../shared/types';
import { batchImportAccountsCatalogHelper } from './accounts-catalog-import';

export function seedAccountsForCompany(companyId: string, scale = 1): Map<string, string> {
  return seedAccountsForCompanyOnDb(db, companyId, scale);
}

export { assertNoLockedPeriodsOnSqlite as assertNoLockedPeriodsSqlite } from './accounts-catalog-import';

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
  rows: ReadonlyArray<CatalogImportRow>
): { importedCount: number; updatedCount: number } {
  return batchImportAccountsCatalogHelper(companyId, getAccounts(companyId), rows);
}
