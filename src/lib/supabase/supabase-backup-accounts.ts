import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeAccountInitialBalance, toCents } from '../../shared/accounting-engine';
import { inferAccountNatureFromCode, inferAccountTypeFromCode, normalizeParentCode, validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountNature, AccountType } from '../../shared/types';
import { assertNoLockedPeriodsInSupabase } from './supabase-accounts-guards';
import { chunkArray } from './supabase-pagination';
import { type BatchImportAccountRow, loadImportAccountContext } from './supabase-backup-account-context';
export { type BatchImportAccountRow } from './supabase-backup-account-context';

export async function batchImportAccountsWithClient(
  client: SupabaseClient,
  companyId: string,
  rows: BatchImportAccountRow[],
  checkPeriodOpen?: (cid: string, yr: number, per: number) => Promise<void>
): Promise<{ importedCount: number; updatedCount: number }> {
  if (!rows || rows.length === 0) return { importedCount: 0, updatedCount: 0 };

  const { compYear, existingByCode, parentCodesWithChildren, accountsWithMovements } = await loadImportAccountContext(client, companyId, rows);

  const preexistingCodes = new Set(existingByCode.keys());
  const graph = new Map<string, { code: string; parentCode: string | null; level?: number }>();
  for (const [c, e] of existingByCode) graph.set(c, { code: c, parentCode: e.parentCode, level: e.level });
  const touchedCodes = new Set<string>();
  let needsPeriodCheck = false;
  let importedCount = 0;
  let updatedCount = 0;
  const dedupedByCode = new Map<string, Record<string, unknown>>();

  for (const r of rows) {
    if (!r || !r.code || !r.name) continue;
    const code = r.code.trim();
    const rawSat = r.satGroupCode?.trim() || undefined;
    const dType: AccountType = (r.type as AccountType) || inferAccountTypeFromCode(code, undefined, rawSat);
    const nature: AccountNature = inferAccountNatureFromCode(dType, r.nature, code, rawSat);
    const initialBalance = normalizeAccountInitialBalance(Number(r.initialBalance || 0), dType);
    const inferredLevel = code.includes('-')
      ? Math.max(
          1,
          Math.min(
            SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL,
            code.split('-').filter((seg) => !/^0+$/.test(seg)).length
          )
        )
      : 3;
    const level =
      r.level !== undefined &&
      Number.isInteger(Number(r.level)) &&
      Number(r.level) >= 1 &&
      Number(r.level) <= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL
        ? Number(r.level)
        : inferredLevel;

    const prev = existingByCode.get(code);
    const hasMovements = prev ? accountsWithMovements.has(prev.id) : false;
    if (prev) {
      const diffBal = toCents(prev.initialBalance) !== toCents(initialBalance);
      const diffNat = prev.nature !== nature;
      const diffType = Boolean(prev.type) && prev.type !== dType;
      if (hasMovements && (diffNat || diffType)) {
        throw new Error(
          `ACCOUNT_HAS_MOVEMENTS: No se puede cambiar la naturaleza o el tipo de la cuenta ${code} porque ya tiene movimientos contables registrados.`
        );
      }
      if (diffBal || diffNat || diffType) needsPeriodCheck = true;
    } else if (toCents(initialBalance) !== 0) {
      needsPeriodCheck = true;
    }

    const hasChildren = parentCodesWithChildren.has(code);
    const isAffectable = hasChildren
      ? false
      : hasMovements
        ? true
        : r.isAffectable !== undefined
          ? r.isAffectable
          : prev
            ? prev.isAffectable
            : level >= 3;

    const incomingParent = normalizeParentCode(code, r.parentCode);
    const resolvedParentCode = incomingParent ?? normalizeParentCode(code, prev?.parentCode);
    if (resolvedParentCode && resolvedParentCode !== (prev?.parentCode ?? null) && preexistingCodes.has(resolvedParentCode)) {
      const parent = existingByCode.get(resolvedParentCode);
      if (parent && accountsWithMovements.has(parent.id)) {
        throw new Error('No se puede crear la subcuenta ' + code + ' bajo ' + resolvedParentCode + ' porque la cuenta padre ya tiene movimientos contables.');
      }
      if (parent && toCents(parent.initialBalance) !== 0) {
        throw new Error('No se puede crear la subcuenta ' + code + ' bajo ' + resolvedParentCode + ' porque la cuenta padre tiene saldo inicial.');
      }
    }
    graph.set(code, { code, parentCode: resolvedParentCode, level });
    touchedCodes.add(code);
    const resolvedCurrency = r.currency === 'USD' ? 'USD' : r.currency === 'MXN' ? 'MXN' : prev?.currency ?? 'MXN';
    const resolvedId = prev?.id || r.id || `${companyId}_${code}`;

    if (!dedupedByCode.has(code)) {
      if (prev) updatedCount += 1;
      else importedCount += 1;
    }

    dedupedByCode.set(code, {
      id: resolvedId,
      company_id: companyId,
      code,
      name: r.name.trim(),
      parent_code: resolvedParentCode,
      level,
      type: (r.type as AccountType) || dType,
      nature,
      sat_group_code: rawSat || code.slice(0, 3),
      is_affectable: isAffectable,
      currency: resolvedCurrency,
      initial_balance: initialBalance
    });
  }

  const hierarchyIssues = validateAccountParentGraph([...graph.values()], { onlyCodes: touchedCodes });
  if (hierarchyIssues.length > 0) {
    throw new Error('Jerarquía de cuentas inválida: ' + hierarchyIssues.map((x) => x.message).join(' '));
  }

  if (needsPeriodCheck) {
    if (checkPeriodOpen) {
      await checkPeriodOpen(companyId, compYear, 1);
    } else {
      await assertNoLockedPeriodsInSupabase(
        companyId,
        'modificar saldos iniciales, naturaleza o tipo de cuentas'
      );
    }
  }

  const accountsToUpsert = Array.from(dedupedByCode.values());
  for (const chunk of chunkArray(accountsToUpsert, 200)) {
    const { error } = await client.from('accounts').upsert(chunk, {
      onConflict: 'company_id,code'
    });
    if (error) throw new Error(error.message);
  }

  return { importedCount, updatedCount };
}
