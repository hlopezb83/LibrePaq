import { getPeriodLocksByYear } from './supabase-period-locks-batch';
import { cfdiFiles } from './query-contracts';
import { isCloudBackendActive, supabase } from '../supabase';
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

  getPeriodLocksByYear,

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
    return cfdiFiles.parse(data || []);
  }
};
