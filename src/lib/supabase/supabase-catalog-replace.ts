import type { BatchImportAccountRowPayload } from '../data-client-payloads.types';
import { periods } from './query-contracts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { replacementCatalog } from '../../shared/catalogs/catalog-import';
import { validateAccountParentGraph } from '../../shared/catalogs/account-classification';
import { MESES_SAT } from '../../shared/sat-constants';

export type ReplaceCatalogRowInput = BatchImportAccountRowPayload;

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
): Record<string, unknown>[] {
  const accounts = replacementCatalog(companyId, rows);
  const issues = validateAccountParentGraph(accounts, { requireKnownParent: true });
  if (issues.length > 0) {
    throw new Error(`Jerarquía de cuentas inválida: ${issues.map((x) => x.message).join(' ')}`);
  }

  return accounts;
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
