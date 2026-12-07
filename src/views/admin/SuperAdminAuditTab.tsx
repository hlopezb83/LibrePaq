import { Fragment, useCallback, useState } from 'react';
import { Check, ChevronDown, ChevronRight, ClipboardList, Copy, RefreshCw } from 'lucide-react';
import { Button, IconButton, SectionCard, Select, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { AdminAuditLogEntry, AdminAuditLogsPageQuery } from '../../shared/admin-types';
import { AdminErrorBanner } from './AdminErrorBanner';
import { AdminPaginationBar } from './AdminPaginationBar';
import { AdminSearchInput } from './AdminSearchInput';
import { AdminTableEmptyState } from './AdminTableEmptyState';
import { formatAdminDateTime } from './adminFormatters';
import { AdminAuditMobileList } from './AdminAuditMobileList';

export interface SuperAdminAuditTabProps {
  logs: AdminAuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminAuditLogsPageQuery;
  onQueryChange: (next: AdminAuditLogsPageQuery) => void;
  isLoading: boolean;
  isFetching?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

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

export function SuperAdminAuditTab({
  logs, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching = false, isError = false, onRetry
}: SuperAdminAuditTabProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { copiedKey: copiedTargetId, copy: copyTargetId } = useCopyToClipboard<string>(1800);

  const handleSearchChange = useCallback(
    (search: string) => {
      onQueryChange({ ...query, page: 1, search });
    },
    [query, onQueryChange]
  );

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-600" aria-hidden="true" />
            Bitácora de Auditoría Administrativa
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">Registro inmutable de cambios de acceso, cuotas, soporte y bajas de empresas</p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span role="status" aria-live="polite" className="text-[11px] font-mono tabular-nums text-slate-700">{total.toLocaleString('es-MX')} eventos</span>

          <label htmlFor="admin-audit-target-filter" className="visually-hidden">Filtrar por tipo de objetivo</label>
          <Select
            size="sm"
            id="admin-audit-target-filter"
            value={query.targetType || ''}
            onChange={(e) => onQueryChange({ ...query, page: 1, targetType: e.target.value })}
            className="font-semibold text-slate-700"
          >
            <option value="">Todos los objetivos</option>
            <option value="company">Empresas</option>
            <option value="user">Usuarios</option>
            <option value="workspace">Despachos</option>
            <option value="broadcast">Comunicados</option>
            <option value="platform_alert">Alertas</option>
            <option value="platform">Plataforma</option>
          </Select>

          <AdminSearchInput
            id="admin-audit-search"
            label="Buscar en bitácora por actor, acción u objetivo"
            value={query.search || ''}
            onDebouncedChange={handleSearchChange}
            placeholder="Filtrar por actor, acción u objetivo... (/)"
            clearAriaLabel="Limpiar búsqueda de bitácora"
            isFetching={isFetching}
          />

          {onRetry && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetry}
              disabled={isLoading || isFetching}
              loading={isLoading || isFetching}
              title={isLoading || isFetching ? 'Actualizando bitácora...' : 'Actualizar bitácora de auditoría'}
              aria-label="Actualizar bitácora de auditoría"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Actualizar
            </Button>
          )}
        </div>
      </div>

      {isError && (
        <AdminErrorBanner message="No se pudo cargar la bitácora de auditoría desde Supabase." onRetry={onRetry} />
      )}

      <AdminAuditMobileList
        logs={logs}
        isLoading={isLoading}
        hasActiveFilters={Boolean(query.search || query.targetType)}
        onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', targetType: '' })}
        expandedId={expandedId}
        onToggleExpand={(id) => setExpandedId(expandedId === id ? null : id)}
        copiedTargetId={copiedTargetId}
        onCopyTargetId={(targetId, entryId) => void copyTargetId(targetId, entryId)}
      />

      <TableShell
        caption="Bitácora cronológica de acciones administrativas en LibrePaq Pro"
        stickyHeader
        tableClassName="border-separate border-spacing-0"
        className="hidden md:block max-h-[65vh]"
      >
          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 w-10"><span className="visually-hidden">Detalles</span></th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Fecha / Hora</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Actor</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Acción</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Objetivo</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Resumen</th>
            </tr>
          </thead>
          <tbody className="text-slate-800">
            {isLoading && logs.length === 0 ? (
              [0, 1, 2, 3].map((idx) => (
                <tr key={idx} aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
                  <td className="py-3 px-2.5 border-b border-slate-200"><div className="h-5 w-5 rounded bg-slate-200 mx-auto" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-28 rounded bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-36 rounded bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-5 w-28 rounded-full bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-20 rounded bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-48 rounded bg-slate-200" /></td>
                </tr>
              ))
            ) : logs.length === 0 ? (
              <AdminTableEmptyState
                colSpan={6}
                message="No se encontraron eventos de auditoría con estos filtros."
                hasActiveFilters={Boolean(query.search || query.targetType)}
                onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', targetType: '' })}
              />
            ) : (
              logs.map((entry) => {
                const badge = getActionBadge(entry.action);
                const summary = formatMetadataSummary(entry.metadata);
                const isExpanded = expandedId === entry.id;
                const metadataEntries = Object.entries(entry.metadata || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
                return (
                  <Fragment key={entry.id}>
                    <tr aria-label={`${badge.label} por ${entry.actorEmail}`} className="erp-virtual-row hover:bg-slate-50/80 transition">
                      <td className="py-2 px-2 text-center border-b border-slate-200">
                        <IconButton
                          size="sm"
                          variant="ghost"
                          aria-expanded={isExpanded}
                          aria-controls={`audit-meta-${entry.id}`}
                          ariaLabel={isExpanded ? `Ocultar detalles de evento ${entry.id}` : `Ver detalles de evento ${entry.id}`}
                          onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                          icon={isExpanded ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
                        />
                      </td>
                      <th scope="row" className="py-2.5 px-3.5 font-mono text-[11px] font-semibold text-slate-900 whitespace-nowrap text-left border-b border-slate-200">{formatAdminDateTime(entry.createdAt, true)}</th>
                      <td className="py-2.5 px-3.5 border-b border-slate-200">
                        <p className="font-semibold text-slate-900">{entry.actorEmail}</p>
                        {entry.actorUserId && <p className="font-mono text-[11px] text-slate-600">{entry.actorUserId}</p>}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap border-b border-slate-200">
                        <span title={entry.action}>
                          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 border-b border-slate-200">
                        <span className="font-semibold text-slate-800">{TARGET_TYPE_LABELS[entry.targetType] ?? entry.targetType}</span>
                        {entry.targetId && <p className="font-mono text-[11px] text-slate-600">{entry.targetId}</p>}
                      </td>
                      <td className="py-2.5 px-3.5 max-w-md border-b border-slate-200"><p className="text-[11px] text-slate-700 line-clamp-2" title={summary}>{summary}</p></td>
                    </tr>
                    {isExpanded && (
                      <tr id={`audit-meta-${entry.id}`} className="bg-slate-50/90">
                        <td colSpan={6} className="px-4 py-3 border-b border-slate-200">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">Metadatos completos ({entry.action})</span>
                            {entry.targetId && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => void copyTargetId(entry.targetId as string, entry.id)}
                                leftIcon={copiedTargetId === entry.id ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                              >
                                {copiedTargetId === entry.id ? 'ID copiado' : 'Copiar ID objetivo'}
                              </Button>
                            )}
                          </div>
                          {metadataEntries.length === 0 ? (
                            <p className="text-[11px] text-slate-600">Sin metadatos adicionales registrados.</p>
                          ) : (
                            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-[11px]">
                              {metadataEntries.map(([k, v]) => (
                                <div key={k} className="flex items-baseline gap-1.5 min-w-0">
                                  <dt className="font-semibold text-slate-600 shrink-0">{METADATA_KEY_LABELS[k] ?? k}:</dt>
                                  <dd className="font-mono text-slate-900 break-all">{formatMetadataValue(v)}</dd>
                                </div>
                              ))}
                            </dl>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
      </TableShell>

      <AdminPaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize} itemLabel="eventos" isFetching={isFetching} onPageChange={(nextPage) => onQueryChange({ ...query, page: nextPage })} />
      <span className="visually-hidden" aria-live="polite">
        {copiedTargetId ? 'ID objetivo copiado al portapapeles' : ''}
      </span>
    </SectionCard>
  );
}
