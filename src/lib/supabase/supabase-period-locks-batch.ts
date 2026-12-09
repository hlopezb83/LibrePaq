import { isCiMockRpcFallbackError, supabase } from '../supabase';
import type { PeriodLock } from '../../shared/types';

interface PeriodLockRow {
  company_id?: string | null;
  ejercicio?: number | null;
  periodo?: number | null;
  is_locked?: boolean | null;
  locked_at?: string | null;
  notes?: string | null;
}

function mapPeriodLockRow(
  row: PeriodLockRow,
  fallbackCompanyId: string,
  fallbackEjercicio: number
): PeriodLock {
  return {
    companyId: String(row.company_id || fallbackCompanyId),
    ejercicio: Number(row.ejercicio ?? fallbackEjercicio),
    periodo: Number(row.periodo ?? 0),
    isLocked: Boolean(row.is_locked),
    lockedAt: row.locked_at ? String(row.locked_at) : null,
    notes: row.notes ? String(row.notes) : ''
  };
}

function isMissingLocksRpcError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (isCiMockRpcFallbackError(err)) return true;
  return /42883|PGRST202|does not exist|Could not find the function/i.test(
    `${err.code ?? ''} ${err.message ?? ''}`
  );
}

/**
 * Obtiene todos los candados de periodo de una empresa para un ejercicio en una sola llamada RPC
 * (`get_period_locks_by_year_rpc`), con fallback a consulta filtrada por año en modo mock.
 */
export async function getPeriodLocksByYear(
  companyId: string,
  ejercicio: number
): Promise<PeriodLock[]> {
  if (!supabase || !companyId) return [];

  if (typeof supabase.rpc === 'function') {
    const { data, error } = await supabase.rpc('get_period_locks_by_year_rpc', {
      p_company_id: companyId,
      p_ejercicio: ejercicio
    });
    if (!error && Array.isArray(data)) {
      return (data as PeriodLockRow[]).map((r) => mapPeriodLockRow(r, companyId, ejercicio));
    }
    if (error && !isMissingLocksRpcError(error)) {
      throw new Error(error.message);
    }
  }

  const { data, error } = await supabase
    .from('period_locks')
    .select('*')
    .eq('company_id', companyId)
    .eq('ejercicio', ejercicio)
    .order('periodo', { ascending: true });

  if (error) throw new Error(error.message);
  return ((data ?? []) as PeriodLockRow[]).map((r) => mapPeriodLockRow(r, companyId, ejercicio));
}
