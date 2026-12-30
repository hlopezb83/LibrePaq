import type { CatalogImportRow } from '../../shared/types/chart.types';
import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { replacementCatalog } from '../../shared/catalogs/catalog-import';
import { validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { ensureAccountingRulesTable, deactivateOrphanAccountingRules } from './accounting-rules.repo';
import { assertNoLockedPeriodsOnSqlite } from './accounts-catalog-import';
export { batchImportAccountsCatalogHelper } from './accounts-catalog-import';

export function checkCatalogReplaceEligibilitySqlite(companyId: string): {
  canReplace: boolean;
  hasPolizas: boolean;
  hasBankLines: boolean;
} {
  const polRow = db
    .query('SELECT 1 as ok FROM polizas WHERE company_id = ? LIMIT 1')
    .get(companyId) as { ok?: number } | null;
  const bankRow = db
    .query('SELECT 1 as ok FROM bank_statement_lines WHERE company_id = ? LIMIT 1')
    .get(companyId) as { ok?: number } | null;
  const hasPolizas = Boolean(polRow);
  const hasBankLines = Boolean(bankRow);
  return {
    canReplace: !hasPolizas && !hasBankLines,
    hasPolizas,
    hasBankLines
  };
}

export function replaceCompanyCatalogAtomic(
  companyId: string,
  rows: ReadonlyArray<CatalogImportRow>
): { importedCount: number; updatedCount: number } {
  const accounts = replacementCatalog(companyId, rows);
  const graphIssues = validateAccountParentGraph(accounts, { requireKnownParent: true });
  assertAccountingInvariant(
    graphIssues.length === 0,
    'INVALID_ACCOUNT_HIERARCHY',
    graphIssues.map((x) => x.message).join(' ')
  );

  ensureAccountingRulesTable(db);
  let importedCount = 0;
  const tx = db.transaction(() => {
    const eligibility = checkCatalogReplaceEligibilitySqlite(companyId);
    assertAccountingInvariant(
      !eligibility.hasPolizas,
      'CATALOG_REPLACE_BLOCKED',
      'No se puede reemplazar el catálogo porque existen pólizas registradas en la empresa.'
    );
    assertAccountingInvariant(
      !eligibility.hasBankLines,
      'CATALOG_REPLACE_BLOCKED',
      'No se puede reemplazar el catálogo porque existen estados de cuenta bancarios registrados.'
    );
    assertNoLockedPeriodsOnSqlite(companyId);

    db.prepare('DELETE FROM accounts WHERE company_id = ?').run(companyId);
    const ins = db.prepare(`
      INSERT INTO accounts (
        id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of accounts) {
      ins.run(
        `${companyId}_${item.code}`, companyId, item.code, item.name, item.parentCode,
        item.type, item.nature, item.level, item.isAffectable ? 1 : 0, item.satGroupCode,
        item.currency, item.initialBalance
      );
      importedCount += 1;
    }
    deactivateOrphanAccountingRules(companyId);
  });

  tx();
  return { importedCount, updatedCount: 0 };
}
