import { type BadgeTone } from '../../components/ui';

const ACTION_BADGE_MAP: Array<{ match: string; label: string; tone: BadgeTone }> = [
  { match: 'broadcast.publish', label: 'Publicó Comunicado', tone: 'blue' },
  { match: 'publish_broadcast', label: 'Publicó Comunicado', tone: 'blue' },
  { match: 'clear_broadcast', label: 'Retiró Comunicado', tone: 'amber' },
  { match: 'start_support_impersonation', label: 'Inicio Modo Soporte', tone: 'blue' },
  { match: 'end_support_impersonation', label: 'Fin Modo Soporte', tone: 'slate' },
  { match: 'set_user_role', label: 'Cambió Nivel de Acceso', tone: 'purple' },
  { match: 'set_user_status', label: 'Cambió Estatus Usuario', tone: 'amber' },
  { match: 'upsert_workspace_quota', label: 'Actualizó Cuota', tone: 'emerald' },
  { match: 'inspect_tenant', label: 'Inspeccionó Empresa', tone: 'sky' },
  { match: 'delete_company', label: 'Eliminó Empresa', tone: 'red' },
  { match: 'run_health_scan', label: 'Escaneo Salud SAT', tone: 'sky' },
  { match: 'resolve_platform_alert', label: 'Actualizó Alerta', tone: 'emerald' }
];

export function getActionBadge(action: string): { label: string; tone: BadgeTone } {
  const lower = action.toLowerCase();
  const matched = ACTION_BADGE_MAP.find((item) => lower.includes(item.match));
  if (matched) return { label: matched.label, tone: matched.tone };
  if (lower.includes('delete') || lower.includes('clear') || lower.includes('revoke')) {
    return { label: action, tone: 'red' };
  }
  if (lower.includes('create') || lower.includes('publish') || lower.includes('activate') || lower.includes('resolve')) {
    return { label: action, tone: 'emerald' };
  }
  return { label: action, tone: 'slate' };
}

export function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '[Objeto]';
  }
}

export const TARGET_TYPE_LABELS: Record<string, string> = {
  company: 'Empresa',
  user: 'Usuario',
  workspace: 'Despacho',
  broadcast: 'Comunicado',
  platform_alert: 'Alerta',
  platform: 'Plataforma'
};

export const METADATA_KEY_LABELS: Record<string, string> = {
  actorRole: 'Rol',
  companyRfc: 'RFC',
  rfc: 'RFC',
  companyName: 'Empresa',
  name: 'Empresa',
  planTier: 'Plan',
  maxCompanies: 'Máx. empresas',
  maxCfdisPerMonth: 'Máx. CFDIs/mes',
  maxStorageMb: 'Almacenamiento MB',
  platformRole: 'Nuevo rol',
  status: 'Estatus',
  reason: 'Motivo',
  title: 'Título',
  type: 'Tipo',
  expiresAt: 'Expira',
  clearedCount: 'Comunicados retirados',
  alertsCreated: 'Alertas nuevas',
  openAlertsCount: 'Alertas abiertas',
  code: 'Código',
  ownerEmail: 'Titular',
  userId: 'ID Usuario',
  workspaceId: 'ID Despacho',
  companyId: 'ID Empresa'
};

export function formatMetadataSummary(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length === 0
    ? 'Sin detalles adicionales'
    : entries
        .slice(0, 4)
        .map(([k, v]) => `${METADATA_KEY_LABELS[k] ?? k}: ${formatMetadataValue(v)}`)
        .join(' · ');
}
