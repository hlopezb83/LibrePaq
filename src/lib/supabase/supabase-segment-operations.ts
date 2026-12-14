import { supabase } from '../supabase';
import { fetchWithTimeout, handleResponse } from '../api/api-helpers';
import type { BusinessSegment } from '../../shared/types';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { createDemoBusinessSegment, deleteDemoBusinessSegment, listDemoBusinessSegments, updateDemoBusinessSegment } from '../sandbox/guest-demo-segments';
import { deleteBusinessSegmentInCloud } from './supabase-segments-templates-helpers';
import { useCloudSegmentsTemplates } from './supabase-template-operations';

function mapSupabaseSegment(row: Record<string, unknown>): BusinessSegment {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    code: String(row.code || ''),
    name: String(row.name || ''),
    parentId: row.parent_id ? String(row.parent_id) : null,
    isActive: row.is_active === undefined ? true : Boolean(row.is_active),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

export const segments = {
  async listBusinessSegments(companyId: string): Promise<BusinessSegment[]> {
    if (!companyId) return [];
    if (isGuestDemoMode()) return listDemoBusinessSegments(companyId);
    if (useCloudSegmentsTemplates() && supabase) {
      const { data, error } = await supabase
        .from('business_segments')
        .select('*')
        .eq('company_id', companyId)
        .order('code', { ascending: true });
      if (error) throw new Error(error.message);
      return (data || []).map((r) => mapSupabaseSegment(r as Record<string, unknown>));
    }
    const res = await fetchWithTimeout(`/api/business-segments?companyId=${encodeURIComponent(companyId)}`);
    return handleResponse<BusinessSegment[]>(res);
  },

  async createBusinessSegment(payload: { companyId: string; code: string; name: string; parentId?: string | null; isActive?: boolean }): Promise<BusinessSegment> {
    if (isGuestDemoMode()) return createDemoBusinessSegment(payload);
    if (useCloudSegmentsTemplates() && supabase) {
      const id = `seg_${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from('business_segments')
        .insert({
          id,
          company_id: payload.companyId,
          code: payload.code.trim().toUpperCase(),
          name: payload.name.trim(),
          parent_id: payload.parentId || null,
          is_active: payload.isActive ?? true,
          created_at: now,
          updated_at: now
        })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return mapSupabaseSegment(data as Record<string, unknown>);
    }
    const res = await fetchWithTimeout('/api/business-segments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return handleResponse<BusinessSegment>(res);
  },

  async updateBusinessSegment(
    id: string,
    payload: {
      companyId: string;
      code: string;
      name: string;
      parentId?: string | null;
      isActive?: boolean;
    }
  ): Promise<BusinessSegment> {
    if (isGuestDemoMode()) return updateDemoBusinessSegment(id, payload);
    if (useCloudSegmentsTemplates() && supabase) {
      const { data, error } = await supabase
        .from('business_segments')
        .update({
          code: payload.code.trim().toUpperCase(),
          name: payload.name.trim(),
          parent_id: payload.parentId || null,
          is_active: payload.isActive ?? true,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('company_id', payload.companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return mapSupabaseSegment(data as Record<string, unknown>);
    }
    const res = await fetchWithTimeout(`/api/business-segments/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return handleResponse<BusinessSegment>(res);
  },

  async deleteBusinessSegment(id: string, companyId: string): Promise<{ deleted: boolean }> {
    if (isGuestDemoMode()) return deleteDemoBusinessSegment(id, companyId);
    if (useCloudSegmentsTemplates() && supabase) {
      await deleteBusinessSegmentInCloud(id, companyId);
      return { deleted: true };
    }
    const res = await fetchWithTimeout(
      `/api/business-segments/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE' }
    );
    return handleResponse<{ deleted: boolean }>(res);
  },
};
