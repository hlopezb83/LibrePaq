import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { Button, IconButton, type BadgeTone } from '../../components/ui';
import { c26, c8 } from '../../components/ui/cls';
import type { AdminAuditLogEntry } from '../../shared/admin-types';
import type { useHistorialAdmin } from './SuperAdminAuditTab';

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

function getActionBadge(action: string): { label: string; tone: BadgeTone } {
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

function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '[Objeto]';
  }
}

const TARGET_TYPE_LABELS: Record<string, string> = {
  company: 'Empresa',
  user: 'Usuario',
  workspace: 'Despacho',
  broadcast: 'Comunicado',
  platform_alert: 'Alerta',
  platform: 'Plataforma'
};

const METADATA_KEY_LABELS: Record<string, string> = {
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

export function filaAuditoria(
  entry: AdminAuditLogEntry,
  { expandedId, setExpandedId, copiedTargetId, copyTargetId }: ReturnType<typeof useHistorialAdmin>,
  layout: 'mobile' | 'table'
) {
  const mobile = layout === 'mobile';
  const { id, targetId, metadata } = entry;
  const isExpanded = expandedId === id;
  const detailId = mobile ? `audit-mobile-meta-${id}` : `audit-meta-${id}`;
  const entries = Object.entries(metadata || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  const summary = entries.length === 0
    ? 'Sin detalles adicionales'
    : entries.slice(0, 4).map(([k, v]) => `${METADATA_KEY_LABELS[k] ?? k}: ${formatMetadataValue(v)}`).join(' · ');
  const toggle = (
    <IconButton
      size="sm"
      variant="ghost"
      aria-expanded={isExpanded}
      aria-controls={detailId}
      ariaLabel={isExpanded ? `Ocultar detalles de evento ${id}` : `Ver detalles de evento ${id}`}
      onClick={() => setExpandedId(isExpanded ? null : id)}
      icon={isExpanded ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
    />
  );
  const copy = isExpanded && targetId && (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => void copyTargetId(targetId, id)}
      leftIcon={copiedTargetId === id ? <Check className={c26} aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
    >
      {copiedTargetId === id ? 'ID copiado' : 'Copiar ID objetivo'}
    </Button>
  );
  const details = isExpanded && (entries.length === 0 ? (
    <p className={c8}>Sin metadatos adicionales registrados.</p>
  ) : (
    <dl className={mobile ? 'space-y-1 text-[11px]' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-[11px]'}>
      {entries.map(([k, v]) => (
        <div key={k} className={mobile ? 'flex flex-wrap items-baseline gap-1 min-w-0' : 'flex items-baseline gap-1.5 min-w-0'}>
          <dt className="font-semibold text-slate-600 shrink-0">{METADATA_KEY_LABELS[k] ?? k}:</dt>
          <dd className="font-mono text-slate-900 break-all">{formatMetadataValue(v)}</dd>
        </div>
      ))}
    </dl>
  ));
  const target = TARGET_TYPE_LABELS[entry.targetType] ?? entry.targetType;
  return { badge: getActionBadge(entry.action), summary, target, isExpanded, detailId, toggle, copy, details };
}
