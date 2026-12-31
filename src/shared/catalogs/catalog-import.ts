import { normalizeAccountInitialBalance } from '../engine/invariants-and-math';
import { SAFETY_BOUNDS } from '../sat-constants';
import type { Account, AccountType, CatalogImportRow } from '../types/chart.types';
import { inferAccountNatureFromCode, inferAccountTypeFromCode, normalizeParentCode } from './account-classification';

export type CatalogRow = Omit<CatalogImportRow, 'type' | 'nature'> & {
  id?: string;
  type?: string;
  nature?: string;
};

export function classifyCatalogRow(row: CatalogRow) {
  const code = row.code.trim();
  const rawSat = row.satGroupCode?.trim() || undefined;
  const type = (row.type as AccountType) || inferAccountTypeFromCode(code, undefined, rawSat);
  const nature = inferAccountNatureFromCode(type, row.nature, code, rawSat);
  return { code, type, nature, satGroupCode: rawSat || code.slice(0, 3) };
}

export function catalogLevel(code: string, level?: number, singleLevel = 1): number {
  if (level !== undefined && Number.isInteger(level) && level >= 1 && level <= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL) {
    return level;
  }
  if (!code.includes('-')) return singleLevel;
  const count = code.split('-').filter(seg => !/^0+$/.test(seg)).length;
  return Math.max(1, Math.min(SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL, count));
}

export function catalogParents(rows: readonly CatalogRow[]) {
  const parents = new Set<string>();
  for (const row of rows) {
    const parent = normalizeParentCode(row?.code?.trim() ?? '', row?.parentCode);
    if (parent) parents.add(parent);
  }
  return parents;
}

export function replacementCatalog(companyId: string, rows: readonly CatalogRow[]) {
  const parents = catalogParents(rows);
  const byCode = new Map<string, Omit<Account, 'companyId'>>();
  for (const row of rows.slice(0, SAFETY_BOUNDS.MAX_CSV_ROWS)) {
    if (!row?.code || !row.name) continue;
    const { code, type, nature, satGroupCode } = classifyCatalogRow(row);
    const level = catalogLevel(code, row.level);
    const isAffectable = !parents.has(code) && (row.isAffectable === undefined ? level >= 3 : Boolean(row.isAffectable));
    byCode.set(code, {
      id: row.id || `${companyId}_${code}`,
      code,
      name: row.name.trim(),
      parentCode: normalizeParentCode(code, row.parentCode),
      type,
      nature,
      level,
      isAffectable,
      satGroupCode,
      currency: row.currency === 'USD' ? 'USD' : 'MXN',
      initialBalance: normalizeAccountInitialBalance(Number(row.initialBalance ?? 0), type)
    });
  }
  return [...byCode.values()];
}
