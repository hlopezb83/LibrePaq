import type { PlatformRole } from '../../shared/admin-types';
import { getRequiredSupabase, isCloudBackendActive } from '../supabase';
import { isReadOnlySupportMode } from '../support-impersonation';

export const states = {
  active: 'Saludable', paused: 'Pausada por cliente', suspended: 'Suspendida',
  error: 'Con errores', waiting: 'Sin vincular', revoked: 'Revocada', disabled: 'Desactivada'
} as const;

export type AdminLink = {
  companyId: string;
  name: string;
  rfc: string;
  orgId: string | null;
  cutoff: string | null;
  enabled: boolean;
  state: keyof typeof states;
  revision: string | null;
  paused: boolean;
  localSuspended: boolean;
  remoteSuspended: boolean;
  lastContactAt: string | null;
  lastSuccessAt: string | null;
  queued: number | null;
  failed: number | null;
  pending: number;
  blocked: number;
  rejected: number;
  alerts: string[];
};
export type AdminDetail = AdminLink & {
  history: Array<{ action: string; at: string; actor: string | null; reason: string | null }>;
  incidents: Array<{ code: string; openedAt: string; resolvedAt: string | null }>;
};
export type AdminPanel = {
  summary: Record<'total' | 'active' | 'paused' | 'suspended' | 'errors' | 'alerts' | 'queued' | 'pending', number>;
  total: number;
  page: number;
  pageSize: number;
  items: AdminLink[];
  detail: AdminDetail | null;
};
export type AdminAction = {
  p_company: string;
  p_action: 'suspend' | 'resume' | 'diagnose';
  p_reason: string;
  p_revision: string;
  p_request: string;
};
export type AdminResult = { action: AdminAction['p_action']; revision: string; localSuspended: boolean; alerts: string[] };

export function cloudAdminAvailable() {
  return isCloudBackendActive();
}

export function canMonitorIntegration(role: PlatformRole, support: boolean, cloud = cloudAdminAvailable()) {
  return role === 'SUPERADMIN' && !support && cloud;
}

export function controlAllowed(row: AdminLink) {
  return row.enabled && !!row.revision && !!row.orgId && !['waiting', 'revoked', 'disabled'].includes(row.state);
}

export function adminError(code?: string) {
  switch (code) {
    case 'LC_SUPPORT_ACTIVE': return 'Termina la sesión de soporte antes de continuar.';
    case 'LC_FORBIDDEN': return 'No tienes acceso a esta operación o la sesión está en Modo Soporte.';
    case 'LC_STALE': return 'La conexión cambió. Actualiza el expediente antes de continuar.';
    case 'LC_NOT_CONNECTED': return 'La empresa ya no está vinculada. Actualiza el directorio.';
    case 'LC_INVALID_REQUEST': return 'Verifica el motivo y vuelve a intentarlo.';
    default: return 'No se pudo verificar la operación. Revisa la conexión e intenta de nuevo.';
  }
}

function assertAdminSession() {
  if (!isCloudBackendActive() || isReadOnlySupportMode()) throw new Error(adminError('LC_FORBIDDEN'));
}

export async function getIntegrationPanel(search: string, state: string, page: number, company?: string) {
  assertAdminSession();
  const { data, error } = await getRequiredSupabase().rpc('lc_admin_panel', {
    p_query: search.trim(), p_state: state, p_page: page, ...(company ? { p_company: company } : {})
  });
  if (error || !data?.summary || !Array.isArray(data.items) || (data.detail && data.detail.companyId !== company)) {
    throw new Error(adminError(error?.message));
  }
  return data;
}

export async function applyIntegrationAction(request: AdminAction) {
  assertAdminSession();
  const { data, error } = await getRequiredSupabase().rpc('lc_admin_action', request);
  if (error || !data || data.action !== request.p_action) throw new Error(adminError(error?.message));
  return data;
}

export async function cloudSupportSession(action: 'start' | 'end' | 'status', company?: string) {
  const { data, error } = await getRequiredSupabase().rpc('lc_support_session', {
    p_action: action, ...(company ? { p_company: company } : {})
  });
  if (error || (action === 'start' && data !== company) || (action === 'end' && data !== null)) {
    throw new Error(adminError(error?.message));
  }
  return data;
}
