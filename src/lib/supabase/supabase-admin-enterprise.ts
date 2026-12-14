import { z } from 'zod';
import { readRows } from './validated-rows';
import { supabase } from '../supabase';
import type { AdminPlatformAlert, PlatformAlertStatus, PlatformRole, WorkspacePlanTier, WorkspaceQuota, WorkspaceQuotaPayload } from '../../shared/admin-types';
import { createDefaultWorkspaceQuota } from '../../shared/admin-constants';
import { isSuperAdminEmail } from '../superadmin-env';
import { supabaseAdminOpsApi } from './supabase-admin-ops';
import { invokeAdminEdge } from './supabase-edge-helper';
import { getAdminCompaniesPaginated, getAdminUsersPaginated, getAdminAuditLogsPaginated } from './supabase-admin-directories';

type Row = Record<string, unknown>;

function mapQuotaRow(row: Row): WorkspaceQuota {
  return {
    workspaceId: String(row.workspace_id || ''),
    userId: row.user_id ? String(row.user_id) : null,
    planTier: String(row.plan_tier || 'FREE') as WorkspacePlanTier,
    maxCompanies: Number(row.max_companies ?? 3),
    maxCfdisPerMonth: Number(row.max_cfdis_per_month ?? 500),
    maxStorageMb: Number(row.max_storage_mb ?? 250),
    notes: row.notes ? String(row.notes) : null,
    updatedAt: String(row.updated_at || new Date().toISOString()),
    updatedBy: row.updated_by ? String(row.updated_by) : null
  };
}

const alertFields = z.object({
  id: z.string().min(1), severity: z.enum(['info', 'warning', 'critical']).default('info'),
  category: z.enum(['fiel_expiry', 'sat_error_spike', 'quota_limit', 'system']).default('system'),
  status: z.enum(['open', 'acknowledged', 'resolved']).default('open'),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

function mapAlertRow(row: Row): AdminPlatformAlert {
  const fields = alertFields.parse(row);
  return {
    id: fields.id,
    code: String(row.code || ''),
    severity: fields.severity,
    category: fields.category,
    title: String(row.title || ''),
    message: String(row.message || ''),
    targetType: String(row.target_type || 'platform'),
    targetId: row.target_id ? String(row.target_id) : null,
    status: fields.status,
    metadata: fields.metadata,
    detectedAt: String(row.detected_at || new Date().toISOString()),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    resolvedBy: row.resolved_by ? String(row.resolved_by) : null
  };
}

export const supabaseAdminEnterpriseApi = {
  getAdminCompaniesPaginated,
  getAdminUsersPaginated,
  getAdminAuditLogsPaginated,

  async setAdminUserRole(userId: string, platformRole: PlatformRole): Promise<{ userId: string; platformRole: PlatformRole }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ userId: string; platformRole: PlatformRole }>('admin-ops', {
      action: 'SET_USER_ROLE', userId, platformRole
    });
    if (!res.unavailable && res.data) return { userId: res.data.userId, platformRole: res.data.platformRole };

    const { data: authData } = await supabase.auth.getUser();
    if (platformRole !== 'SUPERADMIN' && authData?.user?.id === userId) {
      throw new Error('No puedes degradar tu propio rol SuperAdmin');
    }
    const { data: targetProf, error: targetErr } = await supabase.from('user_profiles').select('id, email').eq('id', userId).maybeSingle();
    if (targetErr) throw new Error(targetErr.message);
    if (!targetProf) throw new Error('Usuario no encontrado.');
    if (platformRole !== 'SUPERADMIN' && targetProf.email && isSuperAdminEmail(String(targetProf.email))) {
      throw new Error('No puedes degradar una cuenta SuperAdmin principal');
    }

    const { error } = await supabase.from('user_profiles').update({ platform_role: platformRole, is_superadmin: platformRole === 'SUPERADMIN' }).eq('id', userId);
    if (error) throw new Error(error.message);

    await supabaseAdminOpsApi.recordAdminAuditLog({ action: 'SET_USER_ROLE', targetType: 'user', targetId: userId, metadata: { platformRole } });
    return { userId, platformRole };
  },

  async getWorkspaceQuota(workspaceId: string): Promise<WorkspaceQuota> {
    if (!supabase || !workspaceId.trim()) throw new Error('No se puede consultar la cuota del despacho.');
    const { data, error } = await supabase.from('workspace_quotas').select('*').eq('workspace_id', workspaceId);
    // Solo una consulta exitosa sin filas acredita que se aplica el plan base.
    if (error || !Array.isArray(data)) throw new Error('No se pudo consultar la cuota del despacho.');
    if (data.length === 0) return createDefaultWorkspaceQuota(workspaceId);
    const row = data[0] as Row;
    if (
      data.length !== 1 || row?.workspace_id !== workspaceId ||
      !['FREE', 'PRO', 'DESPACHO', 'ENTERPRISE'].includes(String(row.plan_tier)) ||
      ![row.max_companies, row.max_cfdis_per_month, row.max_storage_mb].every(Number.isInteger)
    ) throw new Error('No se pudo verificar la cuota del despacho.');
    return mapQuotaRow(row);
  },

  async upsertWorkspaceQuota(workspaceId: string, payload: WorkspaceQuotaPayload): Promise<WorkspaceQuota> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ quota: WorkspaceQuota }>('admin-ops', { action: 'UPSERT_WORKSPACE_QUOTA', workspaceId, ...payload });
    if (!res.unavailable && res.data?.quota) return res.data.quota;

    let resolvedUserId: string | null = payload.userId ?? null;
    if (payload.userId === undefined) {
      const { data: existingQuota, error: ownerError } = await supabase
        .from('workspace_quotas').select('user_id').eq('workspace_id', workspaceId).maybeSingle();
      if (ownerError) throw new Error('No se pudo verificar al titular de la cuota. Intenta de nuevo.');
      resolvedUserId = (existingQuota as Row | null)?.user_id ? String((existingQuota as Row).user_id) : null;
    }

    const { data: authData } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('workspace_quotas').upsert({
      workspace_id: workspaceId, user_id: resolvedUserId, plan_tier: payload.planTier,
      max_companies: payload.maxCompanies, max_cfdis_per_month: payload.maxCfdisPerMonth,
      max_storage_mb: payload.maxStorageMb, notes: payload.notes ?? null,
      updated_at: new Date().toISOString(), updated_by: authData?.user?.email || authData?.user?.id || null
    }, { onConflict: 'workspace_id' }).select('*').single();

    if (error || !data) throw new Error(error?.message || 'Error al guardar cuota de workspace');
    await supabaseAdminOpsApi.recordAdminAuditLog({
      action: 'UPSERT_WORKSPACE_QUOTA', targetType: 'workspace', targetId: workspaceId,
      metadata: { planTier: payload.planTier, maxCompanies: payload.maxCompanies }
    });
    return mapQuotaRow(data as Row);
  },

  async getAdminPlatformAlerts(status: 'ALL' | PlatformAlertStatus = 'ALL'): Promise<AdminPlatformAlert[]> {
    if (!supabase) return [];
    let query = supabase.from('platform_alerts').select('*').order('detected_at', { ascending: false }).limit(100);
    if (status !== 'ALL') query = query.eq('status', status);
    const { data, error } = await query;
    if (error || !data) return [];
    const alerts = readRows(data).map(mapAlertRow);
    return alerts;
  },

  async runAdminHealthScan(): Promise<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }>('admin-health-monitor', {});
    if (!res.unavailable && res.data) {
      return {
        scannedAtIso: String(res.data.scannedAtIso || new Date().toISOString()),
        alertsCreated: Number(res.data.alertsCreated ?? 0),
        openAlertsCount: Number(res.data.openAlertsCount ?? 0)
      };
    }

    const { data: rpcData, error: rpcErr } = await supabase.rpc('admin_run_health_scan');
    if (rpcErr) throw new Error(rpcErr.message);
    if (rpcData && typeof rpcData === 'object') {
      const r = rpcData as Row;
      return {
        scannedAtIso: String(r.scannedAtIso || new Date().toISOString()),
        alertsCreated: Number(r.alertsCreated ?? 0),
        openAlertsCount: Number(r.openAlertsCount ?? 0)
      };
    }
    return { scannedAtIso: new Date().toISOString(), alertsCreated: 0, openAlertsCount: 0 };
  },

  async updateAdminPlatformAlertStatus(alertId: string, status: PlatformAlertStatus): Promise<AdminPlatformAlert> {
    if (!supabase) throw new Error('Supabase no disponible');
    const res = await invokeAdminEdge<{ alert: AdminPlatformAlert }>('admin-ops', { action: 'RESOLVE_PLATFORM_ALERT', alertId, status });
    if (!res.unavailable && res.data?.alert) return res.data.alert;

    const nowIso = new Date().toISOString();
    const { data: authData } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('platform_alerts').update({
      status,
      resolved_at: status === 'resolved' ? nowIso : null,
      resolved_by: status === 'resolved' ? (authData?.user?.email || authData?.user?.id || null) : null
    }).eq('id', alertId).select('*').single();

    if (error || !data) throw new Error(error?.message || 'No se pudo actualizar el estado de la alerta');
    await supabaseAdminOpsApi.recordAdminAuditLog({ action: 'RESOLVE_PLATFORM_ALERT', targetType: 'platform_alert', targetId: alertId, metadata: { status } });
    return mapAlertRow(data as Row);
  }
};
