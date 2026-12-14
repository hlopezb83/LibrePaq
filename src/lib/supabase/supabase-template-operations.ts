import { isCloudBackendActive, supabase } from '../supabase';
import { fetchWithTimeout, handleResponse } from '../api/api-helpers';
import type { PolizaTemplate, PolizaTemplateMovement, PolizaType } from '../../shared/types';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { createDemoPolizaTemplate, deleteDemoPolizaTemplate, listDemoPolizaTemplates, updateDemoPolizaTemplate } from '../sandbox/guest-demo-templates';

export function useCloudSegmentsTemplates(): boolean {
  return isCloudBackendActive();
}

function mapSupabaseTemplate(row: Record<string, unknown>): PolizaTemplate {
  let movs: PolizaTemplateMovement[] = [];
  if (Array.isArray(row.movements_json)) {
    movs = row.movements_json as PolizaTemplateMovement[];
  } else if (typeof row.movements_json === 'string') {
    try {
      movs = JSON.parse(row.movements_json) as PolizaTemplateMovement[];
    } catch {
      movs = [];
    }
  }
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    name: String(row.name || ''),
    tipo: (String(row.tipo || 'DIARIO') as PolizaType),
    conceptoDefault: String(row.concepto_default || ''),
    movementsJson: movs,
    isActive: row.is_active === undefined ? true : Boolean(row.is_active),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

export const templates = {
  async listPolizaTemplates(companyId: string): Promise<PolizaTemplate[]> {
    if (!companyId) return [];
    if (isGuestDemoMode()) return listDemoPolizaTemplates(companyId);
    if (useCloudSegmentsTemplates() && supabase) {
      const { data, error } = await supabase
        .from('poliza_templates')
        .select('*')
        .eq('company_id', companyId)
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (error) throw new Error(error.message);
      return (data || []).map((r) => mapSupabaseTemplate(r as Record<string, unknown>));
    }
    const res = await fetchWithTimeout(`/api/poliza-templates?companyId=${encodeURIComponent(companyId)}`);
    return handleResponse<PolizaTemplate[]>(res);
  },

  async createPolizaTemplate(payload: { companyId: string; name: string; tipo: PolizaType; conceptoDefault: string; movementsJson: PolizaTemplateMovement[] }): Promise<PolizaTemplate> {
    if (isGuestDemoMode()) return createDemoPolizaTemplate(payload);
    if (useCloudSegmentsTemplates() && supabase) {
      const id = `ptpl_${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from('poliza_templates')
        .insert({
          id,
          company_id: payload.companyId,
          name: payload.name.trim(),
          tipo: payload.tipo,
          concepto_default: payload.conceptoDefault.trim(),
          movements_json: payload.movementsJson,
          is_active: true,
          created_at: now,
          updated_at: now
        })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return mapSupabaseTemplate(data as Record<string, unknown>);
    }
    const res = await fetchWithTimeout('/api/poliza-templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return handleResponse<PolizaTemplate>(res);
  },

  async updatePolizaTemplate(id: string, payload: { companyId: string; name: string; tipo: PolizaType; conceptoDefault: string; movementsJson: PolizaTemplateMovement[] }): Promise<PolizaTemplate> {
    if (isGuestDemoMode()) return updateDemoPolizaTemplate(id, payload);
    if (useCloudSegmentsTemplates() && supabase) {
      const { data, error } = await supabase
        .from('poliza_templates')
        .update({
          name: payload.name.trim(),
          tipo: payload.tipo,
          concepto_default: payload.conceptoDefault.trim(),
          movements_json: payload.movementsJson,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('company_id', payload.companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return mapSupabaseTemplate(data as Record<string, unknown>);
    }
    const res = await fetchWithTimeout(`/api/poliza-templates/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return handleResponse<PolizaTemplate>(res);
  },

  async deletePolizaTemplate(id: string, companyId: string): Promise<{ deleted: boolean }> {
    if (isGuestDemoMode()) return deleteDemoPolizaTemplate(id, companyId);
    if (useCloudSegmentsTemplates() && supabase) {
      const { error } = await supabase
        .from('poliza_templates')
        .delete()
        .eq('id', id)
        .eq('company_id', companyId);
      if (error) throw new Error(error.message);
      return { deleted: true };
    }
    const res = await fetchWithTimeout(
      `/api/poliza-templates/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE' }
    );
    return handleResponse<{ deleted: boolean }>(res);
  },
};
