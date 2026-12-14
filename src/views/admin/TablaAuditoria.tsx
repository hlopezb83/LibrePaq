import { Fragment } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { AdminTableEmptyState, Button, IconButton, StatusBadge, TableShell } from '../../components/ui';
import { formatAdminDateTime } from './adminFormatters';
import type { useHistorialAdmin } from './SuperAdminAuditTab';
import { getActionBadge, formatMetadataValue, TARGET_TYPE_LABELS, METADATA_KEY_LABELS, formatMetadataSummary } from './formatoAuditoria';

export function TablaAuditoria(estado: ReturnType<typeof useHistorialAdmin>) {
  const {
    logs, query, onQueryChange, isLoading, expandedId, setExpandedId, copiedTargetId,
    copyTargetId
  } = estado;
  return (
    <>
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
    </>
  );
}
