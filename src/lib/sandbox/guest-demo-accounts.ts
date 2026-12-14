import { normalizeAccountInitialBalance, validateAccountHierarchy } from '../../shared/accounting-engine';
import { inferAccountNatureFromCode, inferAccountTypeFromCode, normalizeParentCode, validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { Account, AccountNature, AccountType } from '../../shared/types';
import type { BatchImportAccountRowPayload } from '../data-client.types';
import { requireDemoCompany, getGuestDemoState } from './guest-demo-store';

export async function replaceGuestDemoCatalog(
  companyId: string,
  rows: BatchImportAccountRowPayload[]
): Promise<{ importedCount: number; updatedCount: number }> {
  const s = getGuestDemoState();
  requireDemoCompany(companyId, s);
  const hasLocked = s.periodLocks.some((l) => l.companyId === companyId && l.isLocked);
  if (hasLocked) {
    throw new Error('Existe al menos un periodo contable bloqueado ante el SAT. Ábrelo primero para reemplazar el catálogo.');
  }
  if (s.polizas.some((p) => p.companyId === companyId) || s.bankLines.some((b) => b.companyId === companyId)) {
    throw new Error('No es posible reemplazar el catálogo: la empresa ya tiene pólizas o líneas bancarias.');
  }
  const parentSet = new Set<string>();
  for (const r of rows) {
    const p = normalizeParentCode(r?.code?.trim() ?? '', r?.parentCode);
    if (p) parentSet.add(p);
  }
  const nextAccounts: Account[] = [];
  for (const r of rows.slice(0, SAFETY_BOUNDS.MAX_CSV_ROWS)) {
    if (!r?.code || !r?.name) continue;
    const code = r.code.trim();
    const rawSat = r.satGroupCode?.trim() || undefined;
    const type: AccountType = (r.type as AccountType) || inferAccountTypeFromCode(code, undefined, rawSat);
    const nature: AccountNature = inferAccountNatureFromCode(type, r.nature, code, rawSat);
    const level = r.level ?? 3;
    nextAccounts.push({
      id: r.id || `${companyId}_${code}`,
      companyId,
      code,
      name: r.name.trim(),
      parentCode: normalizeParentCode(code, r.parentCode),
      type,
      nature,
      level,
      isAffectable: parentSet.has(code) ? false : (r.isAffectable ?? level >= 3),
      satGroupCode: rawSat || code.slice(0, 3),
      currency: r.currency === 'USD' ? 'USD' : 'MXN',
      initialBalance: normalizeAccountInitialBalance(Number(r.initialBalance ?? 0), type)
    });
  }
  const issues = validateAccountParentGraph(nextAccounts, { requireKnownParent: true });
  if (issues.length > 0) {
    throw new Error(`Jerarquía de cuentas inválida: ${issues.map((x) => x.message).join(' ')}`);
  }
  s.accounts = [...s.accounts.filter((a) => a.companyId !== companyId), ...nextAccounts];
  return { importedCount: nextAccounts.length, updatedCount: 0 };
}

export async function createGuestDemoAccount(payload: {
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType | string;
  nature: AccountNature | string;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency?: 'MXN' | 'USD';
  initialBalance: number;
}): Promise<Account> {
  const s = getGuestDemoState();
  requireDemoCompany(payload.companyId, s);
  const companyAccounts = s.accounts.filter((a) => a.companyId === payload.companyId);
  validateAccountHierarchy(companyAccounts, payload.parentCode, payload.code);
  const resolvedType = payload.type as AccountType;
  const resolvedNature = payload.nature as AccountNature;
  const initialBalance = normalizeAccountInitialBalance(Number(payload.initialBalance || 0), resolvedType);
  const acc: Account = {
    ...payload,
    type: resolvedType,
    nature: resolvedNature,
    currency: payload.currency ?? 'MXN',
    initialBalance,
    id: `acc_${crypto.randomUUID().slice(0, 10)}`
  };
  s.accounts.push(acc);
  return acc;
}

export async function updateGuestDemoAccount(
  accountId: string,
  payload: {
    name?: string;
    satGroupCode?: string;
    type?: AccountType | string;
    nature?: AccountNature | string;
    currency?: 'MXN' | 'USD';
    initialBalance?: number;
  }
): Promise<Account & { updated: boolean }> {
  const s = getGuestDemoState();
  const acc = s.accounts.find((a) => a.id === accountId);
  if (!acc) throw new Error('Cuenta no encontrada');
  const nextType = (payload.type as AccountType | undefined) ?? acc.type;
  const nextNature = (payload.nature as AccountNature | undefined) ?? acc.nature;
  const nextBalance =
    payload.initialBalance !== undefined || payload.type !== undefined
      ? normalizeAccountInitialBalance(Number(payload.initialBalance ?? acc.initialBalance ?? 0), nextType)
      : acc.initialBalance;
  Object.assign(acc, payload, { type: nextType, nature: nextNature, initialBalance: nextBalance });
  return { ...acc, updated: true };
}

export async function deleteGuestDemoAccount(accountId: string): Promise<{ deleted: boolean; hasMovements?: boolean }> {
  const s = getGuestDemoState();
  const used = s.polizas.some((p) => p.movements.some((m) => m.accountId === accountId));
  if (used) return { deleted: false, hasMovements: true };
  s.accounts = s.accounts.filter((a) => a.id !== accountId);
  return { deleted: true };
}
