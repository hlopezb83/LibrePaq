import { getAuthHeaders, handleResponse } from '../api/api-helpers';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { getRequiredSupabase, isSupabaseConfigured } from '../supabase';
import { createReadOnlyGuardedClient } from '../support-impersonation';
import type { CustomInpcEntry } from '../../shared/types';

const demoCustomInpcStore = new Map<string, CustomInpcEntry[]>();

function shouldUseCloudInpc(): boolean {
  return (
    typeof window !== 'undefined' &&
    isSupabaseConfigured &&
    (window.location.hostname !== 'localhost' || window.location.search.includes('cloud=true'))
  );
}

const rawCustomInpcClient = {
  async listCustomInpcEntries(companyId: string): Promise<CustomInpcEntry[]> {
    if (!companyId) return [];
    if (isGuestDemoMode()) {
      return [...(demoCustomInpcStore.get(companyId) ?? [])];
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
    const res = await fetch(`/api/custom-inpc?companyId=${encodeURIComponent(companyId)}`, {
      headers: getAuthHeaders()
    });
    return handleResponse<CustomInpcEntry[]>(res);
  },

  async upsertCustomInpcEntry(payload: {
    companyId: string;
    year: number;
    month: number;
    inpcValue: number;
    source?: string;
  }): Promise<CustomInpcEntry> {
    if (isGuestDemoMode()) {
      const entry: CustomInpcEntry = {
        companyId: payload.companyId,
        year: payload.year,
        month: payload.month,
        inpcValue: payload.inpcValue,
        source: payload.source ?? 'MANUAL',
        updatedAt: new Date().toISOString()
      };
      const prev = demoCustomInpcStore.get(payload.companyId) ?? [];
      const next = prev.filter((e) => !(e.year === payload.year && e.month === payload.month));
      next.push(entry);
      demoCustomInpcStore.set(payload.companyId, next);
      return entry;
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
    const res = await fetch('/api/custom-inpc', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    });
    return handleResponse<CustomInpcEntry>(res);
  },

  async deleteCustomInpcEntry(
    companyId: string,
    year: number,
    month: number
  ): Promise<void> {
    if (isGuestDemoMode()) {
      const prev = demoCustomInpcStore.get(companyId) ?? [];
      demoCustomInpcStore.set(
        companyId,
        prev.filter((e) => !(e.year === year && e.month === month))
      );
      return;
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
    const res = await fetch(
      `/api/custom-inpc?companyId=${encodeURIComponent(companyId)}&year=${year}&month=${month}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
    await handleResponse<{ deleted: boolean }>(res);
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
