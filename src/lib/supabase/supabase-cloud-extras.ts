import type { PeriodLock } from '../../shared/types';
import { isCiMockRpcFallbackError, isCloudBackendActive, supabase } from '../supabase';
import { upsert69BBatchToCloud } from './supabase-cxc-sat';
import {
  deleteCustomInpcEntry,
  listCustomInpcEntries,
  upsertCustomInpcEntry
} from './supabase-custom-inpc';
import { loadDeliverableBranding, saveDeliverableBranding } from './supabase-deliverables-branding';
import { fetchDespachoMonitorRows } from './supabase-despacho-monitor';
import { fetchDofUsdRateForDate } from './supabase-dof-rates';
import { getPayrollPeriodSettings, savePayrollPeriodSettings } from './supabase-payroll-settings';
import { assertSupabasePeriodOpen } from './supabase-polizas-locks';

function mapPeriodLockRow(companyId: string, row: Record<string, unknown>): PeriodLock {
  return {
    companyId: String(row.company_id || companyId),
    ejercicio: Number(row.ejercicio || 0),
    periodo: Number(row.periodo || 0),
    isLocked: Boolean(row.is_locked),
    lockedAt: row.locked_at ? String(row.locked_at) : null,
    notes: row.notes ? String(row.notes) : ''
  };
}

export const supabaseCloudExtras = {
  listCustomInpcEntries,
  upsertCustomInpcEntry,
  deleteCustomInpcEntry,
  upsert69BBatchToCloud,
  fetchDofUsdRateForDate,
  getPayrollPeriodSettings,
  savePayrollPeriodSettings,
  loadDeliverableBranding,
  saveDeliverableBranding,
  fetchDespachoMonitorRows,

  async unlinkReversedCancelledCfdis(
    companyId: string,
    cfdiIds: string[],
    reversePolizaId?: string
  ): Promise<{ unlinkedCount: number }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase.rpc('unlink_reversed_cancelled_cfdis_atomic', {
      p_company_id: companyId,
      p_cfdi_ids: cfdiIds,
      p_reverse_poliza_id: reversePolizaId ?? ''
    });
    if (error) throw new Error(error.message);
    const parsed = data as { unlinkedCount?: number; unlinked_count?: number } | null;
    return {
      unlinkedCount: Number(parsed?.unlinkedCount ?? parsed?.unlinked_count ?? cfdiIds.length)
    };
  },

  async getPeriodLocksByYear(companyId: string, ejercicio: number): Promise<PeriodLock[]> {
    if (!supabase || !companyId) return [];
    if (typeof supabase.rpc === 'function') {
      const { data, error } = await supabase.rpc('get_period_locks_by_year_rpc', {
        p_company_id: companyId,
        p_ejercicio: ejercicio
      });
      if (!error && Array.isArray(data)) {
        return (data as Array<Record<string, unknown>>).map((row) => mapPeriodLockRow(companyId, row));
      }
      if (error && !isCiMockRpcFallbackError(error)) {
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
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => mapPeriodLockRow(companyId, row));
  },

  async deleteBankClosureBalance(
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number
  ): Promise<void> {
    if (!supabase) return;
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);
    const { error } = await supabase
      .from('bank_reconciliation_closures')
      .delete()
      .eq('company_id', companyId)
      .eq('account_id', accountId)
      .eq('ejercicio', ejercicio)
      .eq('periodo', periodo);
    if (error) throw new Error(error.message);
  },

  async fetchCloudCfdiXmlBatch(
    ids: readonly string[]
  ): Promise<Array<{ id: string; xml_raw?: string | null }>> {
    if (!isCloudBackendActive() || !supabase || ids.length === 0) return [];
    const { data, error } = await supabase.from('cfdi_documents').select('id, xml_raw').in('id', [...ids]);
    if (error) throw new Error(error.message);
    return (data || []) as Array<{ id: string; xml_raw?: string | null }>;
  }
};
