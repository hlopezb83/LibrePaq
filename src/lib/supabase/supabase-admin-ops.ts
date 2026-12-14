import { readRows } from './validated-rows';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { supabase } from '../supabase';
import type { AdminAuditLogEntry, AdminBroadcastMessage, AdminCompanyDetail, AdminSatHealthResponse, AdminUserStatusPayload } from '../../shared/admin-types';
import { normalizePlatformRole } from '../superadmin-env';
import { invokeAdminEdge } from './supabase-edge-helper';
import { type Row, buildSatHealthFallback, buildCompanyDetailFallback } from './supabase-admin-fallbacks';

const mapBroadcastRow = (row: Row): AdminBroadcastMessage => ({
  id: String(row.id), title: String(row.title || ''), message: String(row.message || ''),
  type: (row.type as AdminBroadcastMessage['type']) || 'info', active: Boolean(row.active),
  startsAt: row.starts_at ? String(row.starts_at) : null, expiresAt: row.expires_at ? String(row.expires_at) : null,
  createdBy: row.created_by ? String(row.created_by) : null,
  createdAt: String(row.created_at || new Date().toISOString()), updatedAt: String(row.updated_at || new Date().toISOString())
});

async function insertAuditFallback(payload: {
  action: string; targetType: string; targetId?: string | null; metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!supabase) return;
  try {
    const { data: authData } = await supabase.auth.getUser();
    await supabase.from('admin_audit_logs').insert({
      id: `audit_${crypto.randomUUID().slice(0, 12)}`, actor_user_id: authData?.user?.id ?? null,
      actor_email: authData?.user?.email || 'superadmin', action: payload.action,
      target_type: payload.targetType, target_id: payload.targetId ?? null,
      metadata: payload.metadata ?? {}, created_at: new Date().toISOString()
    });
  } catch { /* best-effort */ }
}

export const supabaseAdminOpsApi = {
  async getActiveBroadcast(): Promise<AdminBroadcastMessage | null> {
    if (!supabase || isGuestDemoMode()) return null;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const sess = sessionData?.session;
      if (!sess?.access_token || (sess.expires_at && sess.expires_at * 1000 <= Date.now())) {
        return null;
      }
      const { data, error } = await supabase.from('platform_broadcasts').select('*').eq('active', true).order('created_at', { ascending: false }).limit(1);
      if (error || !data || data.length === 0) return null;
      const row = data[0] as Row;
      if (row.starts_at && new Date(String(row.starts_at)).getTime() > Date.now()) return null;
      return row.expires_at && new Date(String(row.expires_at)).getTime() <= Date.now() ? null : mapBroadcastRow(row);
    } catch { return null; }
  },

  async publishBroadcast(payload: { title: string; message: string; type: 'info' | 'warning' | 'success'; expiresAt?: string | null }): Promise<AdminBroadcastMessage> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ broadcast: AdminBroadcastMessage }>('admin-ops', { action: 'PUBLISH_BROADCAST', ...payload });
    if (!res.unavailable && res.data?.broadcast) return res.data.broadcast;

    const nowIso = new Date().toISOString();
    const { data: authData } = await supabase.auth.getUser();
    await supabase.from('platform_broadcasts').update({ active: false, updated_at: nowIso }).eq('active', true);
    const { data: inserted, error } = await supabase.from('platform_broadcasts').insert({
      id: `bcast_${crypto.randomUUID().slice(0, 12)}`, title: payload.title.trim(), message: payload.message.trim(),
      type: payload.type, active: true, starts_at: nowIso, expires_at: payload.expiresAt ?? null,
      created_by: authData?.user?.email || authData?.user?.id || null, created_at: nowIso, updated_at: nowIso
    }).select('*').single();
    if (error || !inserted) throw new Error(error?.message || 'Error al publicar comunicado');
    await insertAuditFallback({ action: 'PUBLISH_BROADCAST', targetType: 'broadcast', targetId: String((inserted as Row).id), metadata: { title: payload.title, type: payload.type } });
    return mapBroadcastRow(inserted as Row);
  },

  async clearBroadcast(): Promise<void> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge('admin-ops', { action: 'CLEAR_BROADCAST' });
    if (!res.unavailable) return;
    const { error } = await supabase.from('platform_broadcasts').update({ active: false, updated_at: new Date().toISOString() }).eq('active', true);
    if (error) throw new Error(error.message);
    await insertAuditFallback({ action: 'CLEAR_BROADCAST', targetType: 'broadcast' });
  },

  async getAdminSatHealth(): Promise<AdminSatHealthResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase.rpc('admin_get_sat_health');
    if (!error && data) return data as AdminSatHealthResponse;
    return buildSatHealthFallback();
  },

  async getAdminCompanyDetail(companyId: string): Promise<AdminCompanyDetail> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase.rpc('admin_get_company_detail', { p_company_id: companyId });
    if (!error) {
      if (!data) throw new Error('Empresa no encontrada');
      return data as AdminCompanyDetail;
    }
    return buildCompanyDetailFallback(companyId);
  },

  async setAdminUserStatus(userId: string, payload: AdminUserStatusPayload): Promise<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }>('admin-ops', { action: 'SET_USER_STATUS', userId, status: payload.status, reason: payload.reason });
    if (!res.unavailable && res.data) return { userId: res.data.userId, status: res.data.status };

    if (payload.status === 'SUSPENDIDO') {
      const { data: targetProf } = await supabase.from('user_profiles').select('email, is_superadmin, platform_role').eq('id', userId).maybeSingle();
      const targetRole = normalizePlatformRole(targetProf?.platform_role ? String(targetProf.platform_role) : null, Boolean(targetProf?.is_superadmin), targetProf?.email ? String(targetProf.email) : userId);
      if (targetRole === 'SUPERADMIN') throw new Error('No es posible suspender una cuenta SuperAdmin');
    }

    const { data, error } = await supabase.from('user_profiles').update({ status: payload.status }).eq('id', userId).select('id');
    if (error) {
      const msgLower = error.message.toLowerCase();
      if (msgLower.includes('row-level security') || msgLower.includes('permission denied') || error.code === '42501') {
        throw new Error('No tienes permisos RLS para cambiar el estatus directamente. Habilita la Edge Function admin-ops para operadores BILLING_OPS.');
      }
      throw new Error(error.message);
    }
    if (!data || data.length === 0) throw new Error('No fue posible actualizar el estatus del usuario (usuario no encontrado o bloqueado por RLS; requiere Edge Function admin-ops).');
    await insertAuditFallback({ action: 'SET_USER_STATUS', targetType: 'user', targetId: userId, metadata: { status: payload.status, reason: payload.reason ?? null } });
    return { userId, status: payload.status };
  },

  async deleteAdminCompany(companyId: string): Promise<{ deleted: boolean; companyId: string }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ deleted: boolean; companyId: string }>('admin-ops', { action: 'DELETE_COMPANY', companyId });
    if (!res.unavailable && res.data) return { deleted: Boolean(res.data.deleted), companyId: res.data.companyId };
    const { error } = await supabase.rpc('delete_company_cascade', { company_id_param: companyId });
    if (error) throw new Error(error.message);
    await insertAuditFallback({ action: 'DELETE_COMPANY', targetType: 'company', targetId: companyId });
    return { deleted: true, companyId };
  },

  async getAdminAuditLogs(limit = 50): Promise<AdminAuditLogEntry[]> {
    if (!supabase) return [];
    const { data, error } = await supabase.from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(limit);
    if (error || !data) {
      if (error) console.warn('Error al consultar admin_audit_logs:', error.message);
      return [];
    }
    return readRows(data).map((r) => ({
      id: String(r.id), actorUserId: r.actor_user_id ? String(r.actor_user_id) : null, actorEmail: String(r.actor_email || ''),
      action: String(r.action || ''), targetType: String(r.target_type || ''), targetId: r.target_id ? String(r.target_id) : null,
      metadata: (r.metadata as Record<string, unknown>) || {}, createdAt: String(r.created_at || '')
    }));
  },

  async recordAdminAuditLog(payload: { action: string; targetType: string; targetId?: string; metadata?: Record<string, unknown> }): Promise<void> {
    if (!supabase) return;
    try {
      const res = await invokeAdminEdge('admin-ops', { action: 'RECORD_AUDIT', auditAction: payload.action, targetType: payload.targetType, targetId: payload.targetId ?? null, metadata: payload.metadata ?? {} });
      if (!res.unavailable) return;
    } catch { /* fallback */ }
    await insertAuditFallback(payload);
  }
};
