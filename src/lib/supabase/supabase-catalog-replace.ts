import { periods } from './query-contracts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeAccountInitialBalance } from '../../shared/accounting-engine';
import {
  inferAccountNatureFromCode,
  inferAccountTypeFromCode,
  normalizeParentCode,
  validateAccountParentGraph
} from '../../shared/catalogs/account-classification';
import { MESES_SAT, SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountNature, AccountType } from '../../shared/types';

export interface ReplaceCatalogRowInput {
  id?: string;
  code: string;
  name: string;
  parentCode?: string | null;
  type?: string;
  nature?: string;
  level?: number;
  satGroupCode?: string;
  isAffectable?: boolean;
  currency?: 'MXN' | 'USD';
  initialBalance?: number;
}

export async function checkCatalogReplaceEligibilityInSupabase(
  client: SupabaseClient,
  companyId: string
): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
  const [polRes, bankRes] = await Promise.all([
    client
      .from('polizas')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', companyId),
    client
      .from('bank_statement_lines')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', companyId)
  ]);

  if (polRes.error) throw new Error(polRes.error.message);
  if (bankRes.error) throw new Error(bankRes.error.message);

  const hasPolizas = (polRes.count ?? 0) > 0;
  const hasBankLines = (bankRes.count ?? 0) > 0;
  return {
    canReplace: !hasPolizas && !hasBankLines,
    hasPolizas,
    hasBankLines
  };
}

export function buildAtomicReplaceCatalogPayload(
  companyId: string,
  rows: ReadonlyArray<ReplaceCatalogRowInput>
) {
  const parentSet = new Set<string>();
  for (const r of rows) {
    const p = normalizeParentCode(r?.code?.trim() ?? '', r?.parentCode);
    if (p) parentSet.add(p);
  }

  const deduped = new Map<string, Record<string, unknown>>();
  for (const r of rows.slice(0, SAFETY_BOUNDS.MAX_CSV_ROWS)) {
    if (!r || !r.code || !r.name) continue;
    const code = r.code.trim();
    const rawSat = r.satGroupCode?.trim() || undefined;
    const type: AccountType = (r.type as AccountType) || inferAccountTypeFromCode(code, undefined, rawSat);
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
        ? Boolean(r.isAffectable)
        : level >= 3;
    const parentCode = normalizeParentCode(code, r.parentCode);
    const initialBalance = normalizeAccountInitialBalance(Number(r.initialBalance ?? 0), type);

    deduped.set(code, {
      id: r.id || `${companyId}_${code}`,
      code,
      name: r.name.trim(),
      parentCode,
      type,
      nature,
      level,
      isAffectable,
      satGroupCode: rawSat || code.slice(0, 3),
      currency: r.currency === 'USD' ? 'USD' : 'MXN',
      initialBalance
    });
  }

  const issues = validateAccountParentGraph(
    Array.from(deduped.values()).map((d) => ({
      code: String(d.code),
      parentCode: d.parentCode as string | null,
      level: d.level as number
    })),
    { requireKnownParent: true }
  );
  if (issues.length > 0) {
    throw new Error(`Jerarquía de cuentas inválida: ${issues.map((x) => x.message).join(' ')}`);
  }

  return Array.from(deduped.values());
}

export async function replaceCompanyCatalogInSupabase(
  client: SupabaseClient,
  companyId: string,
  rows: ReadonlyArray<ReplaceCatalogRowInput>
): Promise<{ importedCount: number; updatedCount: number }> {
  const { data: lockRows, error: lockErr } = await client
    .from('period_locks')
    .select('ejercicio, periodo')
    .eq('company_id', companyId)
    .eq('is_locked', true)
    .order('ejercicio', { ascending: true })
    .order('periodo', { ascending: true })
    .limit(1);
  if (lockErr) throw new Error(lockErr.message);
  const firstLock = (periods.parse(lockRows ?? []))?.[0];
  if (firstLock) {
    const mesNombre = MESES_SAT.find((m) => m.periodo === firstLock.periodo)?.nombre || `Periodo ${firstLock.periodo}`;
    throw new Error(
      `El periodo contable ${mesNombre} ${firstLock.ejercicio} está CERRADO con candado fiscal. Ábrelo primero para reemplazar el catálogo de cuentas.`
    );
  }
  const payload = buildAtomicReplaceCatalogPayload(companyId, rows);
  const { data, error } = await client.rpc('replace_company_catalog_atomic', {
    p_company_id: companyId,
    p_accounts: payload
  });
  if (error) throw new Error(error.message);
  return {
    importedCount: Number(data ?? payload.length),
    updatedCount: 0
  };
}
