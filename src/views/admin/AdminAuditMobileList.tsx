import { LoadingState, StatusBadge } from '../../components/ui';
import { AdminMobileEmptyState } from '../../components/ui/AdminTableEmptyState';
import type { useHistorialAdmin } from './SuperAdminAuditTab';
import { formatAdminDateTime } from './adminFormatters';
import { filaAuditoria } from './formatoAuditoria';

/** Lista compacta en tarjetas para eventos de auditoría en pantallas móviles (< md). */
export function AdminAuditMobileList(estado: ReturnType<typeof useHistorialAdmin>) {
  const { logs, isLoading, emptyState } = estado;
  if (isLoading && logs.length === 0) {
    return <div className="md:hidden"><LoadingState title="Cargando bitácora de auditoría..." /></div>;
  }

  if (logs.length === 0) {
    return (
      <div className="md:hidden">
        <AdminMobileEmptyState {...emptyState} />
      </div>
    );
  }

  return (
    <ul className="md:hidden space-y-3" aria-label="Lista móvil de bitácora de auditoría">
      {logs.map((entry) => {
        const { badge, summary, target, isExpanded, detailId, toggle, copy, details } = filaAuditoria(entry, estado, 'mobile');

        return (
          <li key={entry.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs shadow-2xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                <p className="font-mono text-[11px] font-semibold text-slate-700">{formatAdminDateTime(entry.createdAt, true)}</p>
              </div>
              {toggle}
            </div>

            <div className="text-[11px] text-slate-700 space-y-0.5">
              <p className="font-semibold text-slate-900 break-all">{entry.actorEmail}</p>
              <p className="text-slate-600">
                Objetivo: <strong className="text-slate-800">{target}</strong>
              </p>
              <p className="text-slate-700 line-clamp-2">{summary}</p>
            </div>

            {isExpanded && (
              <div id={detailId} className="pt-2 border-t border-slate-200 space-y-2 bg-slate-50/70 p-2.5 rounded-lg">
                {copy}
                {details}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
