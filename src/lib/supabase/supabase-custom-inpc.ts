import { fiscalLocalOpsApi } from '../api/fiscal-local-ops.api';
import { guestDemoFiscalAssets } from '../sandbox/guest-demo-fiscal-assets';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from '../supabase';
import { createReadOnlyGuardedClient } from '../support-impersonation';
import type { CustomInpcEntry } from '../../shared/types';

function shouldUseCloudInpc(): boolean {
  return isCloudBackendActive();
}

const rawCustomInpcClient = {
  async listCustomInpcEntries(companyId: string): Promise<CustomInpcEntry[]> {
    if (!companyId) return [];
    if (isGuestDemoMode()) {
      return guestDemoFiscalAssets.listCustomInpcEntries(companyId);
    }
    if (shouldUseCloudInpc()) {
      const { data, error } = await getRequiredSupabase()
        .from('custom_inpc_entries')
        .select('*')
        .eq('company_id', companyId)
        .order('year', { ascending: false })
        .order('month', { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r: Record<string, unknown>) => ({
        companyId: String(r.company_id),
        year: Number(r.year),
        month: Number(r.month),
        inpcValue: Number(r.inpc_value),
        source: r.source ? String(r.source) : 'MANUAL',
        updatedAt: r.updated_at ? String(r.updated_at) : undefined
      }));
    }
    return fiscalLocalOpsApi.listCustomInpcEntries(companyId);
  },

  async upsertCustomInpcEntry(payload: {
    companyId: string;
    year: number;
    month: number;
    inpcValue: number;
    source?: string;
  }): Promise<CustomInpcEntry> {
    if (isGuestDemoMode()) {
      return guestDemoFiscalAssets.upsertCustomInpcEntry(payload);
    }
    if (!Number.isFinite(payload.inpcValue) || payload.inpcValue <= 0) {
      throw new Error('El valor INPC debe ser mayor a cero.');
    }
    if (shouldUseCloudInpc()) {
      const now = new Date().toISOString();
      const { data, error } = await getRequiredSupabase()
        .from('custom_inpc_entries')
        .upsert(
          {
            company_id: payload.companyId,
            year: payload.year,
            month: payload.month,
            inpc_value: payload.inpcValue,
            source: payload.source ?? 'MANUAL',
            updated_at: now
          },
          { onConflict: 'company_id,year,month' }
        )
        .select()
        .single();
      if (error) throw new Error(error.message);
      return {
        companyId: String(data.company_id),
        year: Number(data.year),
        month: Number(data.month),
        inpcValue: Number(data.inpc_value),
        source: String(data.source ?? 'MANUAL'),
        updatedAt: String(data.updated_at ?? now)
      };
    }
    return fiscalLocalOpsApi.upsertCustomInpcEntry(payload);
  },

  async deleteCustomInpcEntry(
    companyId: string,
    year: number,
    month: number
  ): Promise<void> {
    if (isGuestDemoMode()) {
      return guestDemoFiscalAssets.deleteCustomInpcEntry(companyId, year, month);
    }
    if (shouldUseCloudInpc()) {
      const { error } = await getRequiredSupabase()
        .from('custom_inpc_entries')
        .delete()
        .eq('company_id', companyId)
        .eq('year', year)
        .eq('month', month);
      if (error) throw new Error(error.message);
      return;
    }
    return fiscalLocalOpsApi.deleteCustomInpcEntry(companyId, year, month);
  }
};

const CUSTOM_INPC_WRITE_METHODS = new Set(['upsertCustomInpcEntry', 'deleteCustomInpcEntry']);

export const customInpcClient: typeof rawCustomInpcClient = createReadOnlyGuardedClient(
  rawCustomInpcClient,
  CUSTOM_INPC_WRITE_METHODS
);

export const listCustomInpcEntries = (companyId: string) =>
  customInpcClient.listCustomInpcEntries(companyId);

export const upsertCustomInpcEntry = (payload: {
  companyId: string;
  year: number;
  month: number;
  inpcValue: number;
  source?: string;
}) => customInpcClient.upsertCustomInpcEntry(payload);

export const deleteCustomInpcEntry = (companyId: string, year: number, month: number) =>
  customInpcClient.deleteCustomInpcEntry(companyId, year, month);
