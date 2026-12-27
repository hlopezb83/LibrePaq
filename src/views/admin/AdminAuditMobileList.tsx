import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { Button, EmptyState, IconButton, LoadingState, StatusBadge } from '../../components/ui';
import type { AdminAuditLogEntry } from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';
import {
  formatMetadataSummary,
  formatMetadataValue,
  getActionBadge,
  METADATA_KEY_LABELS,
  TARGET_TYPE_LABELS
} from './SuperAdminAuditTab';
import { c26, c8 } from '../../components/ui/cls';

interface AdminAuditMobileListProps {
  logs: AdminAuditLogEntry[];
  isLoading: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  expandedId: string | null;
  onToggleExpand: (id: string) => void;
  copiedTargetId: string | null;
  onCopyTargetId: (targetId: string, entryId: string) => void;
}

/** Lista compacta en tarjetas para eventos de auditoría en pantallas móviles (< md). */
export function AdminAuditMobileList({
  logs,
  isLoading,
  hasActiveFilters,
  onResetFilters,
  expandedId,
  onToggleExpand,
  copiedTargetId,
  onCopyTargetId
}: AdminAuditMobileListProps) {
  if (isLoading && logs.length === 0) {
    return <div className="md:hidden"><LoadingState title="Cargando bitácora de auditoría..." /></div>;
  }

  if (logs.length === 0) {
    return (
      <div className="md:hidden">
        <EmptyState
          variant="dashed"
          tone="slate"
          title="No se encontraron eventos de auditoría con estos filtros."
          actions={
            hasActiveFilters ? (
              <Button size="sm" variant="secondary" onClick={onResetFilters}>Limpiar filtros</Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <ul className="md:hidden space-y-3" aria-label="Lista móvil de bitácora de auditoría">
      {logs.map((entry) => {
        const badge = getActionBadge(entry.action);
        const summary = formatMetadataSummary(entry.metadata);
        const isExpanded = expandedId === entry.id;
        const metadataEntries = Object.entries(entry.metadata || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');

        return (
          <li key={entry.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs shadow-2xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                <p className="font-mono text-[11px] font-semibold text-slate-700">{formatAdminDateTime(entry.createdAt, true)}</p>
              </div>
              <IconButton
                size="sm"
                variant="ghost"
                aria-expanded={isExpanded}
                aria-controls={`audit-mobile-meta-${entry.id}`}
                ariaLabel={isExpanded ? `Ocultar detalles de evento ${entry.id}` : `Ver detalles de evento ${entry.id}`}
                onClick={() => onToggleExpand(entry.id)}
                icon={isExpanded ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
              />
            </div>

            <div className="text-[11px] text-slate-700 space-y-0.5">
              <p className="font-semibold text-slate-900 break-all">{entry.actorEmail}</p>
              <p className="text-slate-600">
                Objetivo: <strong className="text-slate-800">{TARGET_TYPE_LABELS[entry.targetType] ?? entry.targetType}</strong>
              </p>
              <p className="text-slate-700 line-clamp-2">{summary}</p>
            </div>

            {isExpanded && (
              <div id={`audit-mobile-meta-${entry.id}`} className="pt-2 border-t border-slate-200 space-y-2 bg-slate-50/70 p-2.5 rounded-lg">
                {entry.targetId && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onCopyTargetId(entry.targetId as string, entry.id)}
                    leftIcon={copiedTargetId === entry.id ? <Check className={c26} aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {copiedTargetId === entry.id ? 'ID copiado' : 'Copiar ID objetivo'}
                  </Button>
                )}
                {metadataEntries.length === 0 ? (
                  <p className={c8}>Sin metadatos adicionales registrados.</p>
                ) : (
                  <dl className="space-y-1 text-[11px]">
                    {metadataEntries.map(([k, v]) => (
                      <div key={k} className="flex flex-wrap items-baseline gap-1 min-w-0">
                        <dt className="font-semibold text-slate-600 shrink-0">{METADATA_KEY_LABELS[k] ?? k}:</dt>
                        <dd className="font-mono text-slate-900 break-all">{formatMetadataValue(v)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
