import { db } from '../connection';
import { assertAccountingInvariant, normalizeAccountInitialBalance } from '../../shared/accounting-engine';
import { inferAccountNatureFromCode, inferAccountTypeFromCode, normalizeParentCode, validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import { ensureAccountingRulesTable, deactivateOrphanAccountingRules } from './accounting-rules.repo';
import type { AccountNature, AccountType } from '../../shared/types';
import { assertNoLockedPeriodsOnSqlite } from './accounts-catalog-import';
export { assertNoLockedPeriodsOnSqlite, batchImportAccountsCatalogHelper } from './accounts-catalog-import';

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
  rows: ReadonlyArray<{
    code: string; name: string; parentCode?: string | null; type?: AccountType;
    nature?: AccountNature; level?: number; satGroupCode?: string;
    isAffectable?: boolean; currency?: 'MXN' | 'USD'; initialBalance?: number;
  }>
): { importedCount: number; updatedCount: number } {
  const parentSet = new Set<string>();
  for (const r of rows) {
    const p = normalizeParentCode(r?.code?.trim() ?? '', r?.parentCode);
    if (p) parentSet.add(p);
  }

  const deduped = new Map<
    string,
    {
      code: string; name: string; parentCode: string | null; type: AccountType;
      nature: AccountNature; level: number; isAffectable: boolean;
      satGroupCode: string; currency: 'MXN' | 'USD'; initialBalance: number;
    }
  >();

  for (const r of rows.slice(0, SAFETY_BOUNDS.MAX_CSV_ROWS)) {
    if (!r || !r.code || !r.name) continue;
    const code = r.code.trim();
    const rawSat = r.satGroupCode?.trim() || undefined;
    const type: AccountType = r.type || inferAccountTypeFromCode(code, undefined, rawSat);
    const nature: AccountNature = inferAccountNatureFromCode(type, r.nature, code, rawSat);
    const segments = code.split('-');
    const inferredLevel =
      segments.length <= 1
        ? 1
        : Math.max(
            1,
            Math.min(
              SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL,
              segments.filter((seg) => !/^0+$/.test(seg)).length
            )
          );
    const level =
      r.level !== undefined && Number.isInteger(r.level) && r.level >= 1 && r.level <= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL
        ? r.level
        : inferredLevel;
    const isAffectable = parentSet.has(code)
      ? false
      : r.isAffectable !== undefined
        ? r.isAffectable
        : level >= 3;
    deduped.set(code, {
      code, name: r.name.trim(), parentCode: normalizeParentCode(code, r.parentCode),
      type, nature, level, isAffectable, satGroupCode: rawSat || code.slice(0, 3),
      currency: r.currency === 'USD' ? 'USD' : 'MXN',
      initialBalance: normalizeAccountInitialBalance(Number(r.initialBalance ?? 0), type)
    });
  }

  const graphIssues = validateAccountParentGraph([...deduped.values()], { requireKnownParent: true });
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

    for (const item of deduped.values()) {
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
