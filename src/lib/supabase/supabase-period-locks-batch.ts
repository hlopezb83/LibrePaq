import { readPeriodLocks } from './validated-rows';
import { isMissingReadRpc, supabase } from '../supabase';
import type { PeriodLock } from '../../shared/types';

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
      return readPeriodLocks(data, companyId, ejercicio);
    }
    if (error && !isMissingReadRpc(error)) {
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
  return readPeriodLocks(data, companyId, ejercicio);
}
