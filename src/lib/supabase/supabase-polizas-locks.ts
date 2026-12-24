import type { SupabaseClient } from '@supabase/supabase-js';
import { assertDocumentIntake, assertOperationalExercise } from '../rebuild-protection';
import { MESES_SAT } from '../../shared/sat-constants';
import type { Account, PolizaType } from '../../shared/types';
import { getRequiredSupabase, supabase } from '../supabase';
import { fetchAllRows } from './supabase-pagination';
import { mapSupabaseAccount } from './supabase-mappers';

export async function assertSupabasePeriodOpen(
  companyId: string,
  year: number,
  period: number,
  clientOverride?: SupabaseClient | null,
  purpose: 'ledger' | 'document' = 'ledger'
): Promise<void> {
  const db = clientOverride ?? supabase;
  if (!db) return;
  if(purpose==='document') await assertDocumentIntake(companyId,year);
  else await assertOperationalExercise(companyId,year);
  const { data, error } = await db
    .from('period_locks')
    .select('is_locked')
    .eq('company_id', companyId)
    .eq('ejercicio', year)
    .eq('periodo', period)
    .maybeSingle();

  if (error) {
    throw new Error(`[Supabase Candado] No se pudo verificar el estado del periodo: ${error.message}`);
  }

  if (data?.is_locked) {
    const mesNombre = MESES_SAT.find((m) => m.periodo === period)?.nombre || `Periodo ${period}`;
    throw new Error(
      `El periodo contable ${mesNombre} ${year} está CERRADO con candado fiscal. Ábrelo primero si necesitas registrar, editar o eliminar pólizas.`
    );
  }
}

export async function resolveNextSupabasePolizaFolio(
  companyId: string,
  tipo: PolizaType,
  year: number,
  period: number
): Promise<number> {
  if (!supabase) return 1;
  const { data, error } = await supabase
    .from('polizas')
    .select('folio')
    .eq('company_id', companyId)
    .eq('tipo', tipo)
    .eq('ejercicio', year)
    .eq('periodo', period)
    .order('folio', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return Number(data?.[0]?.folio || 0) + 1;
}

export async function resolveAccountsMap(
  companyId: string
): Promise<Map<string, Account>> {
  const map = new Map<string, Account>();
  if (!supabase || !companyId) return map;
  const data = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('accounts')
      .select('*')
      .eq('company_id', companyId)
      .order('code', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  );
  for (const row of data) {
    const mapped = mapSupabaseAccount(row as Record<string, unknown>);
    map.set(mapped.id, mapped);
  }
  return map;
}
