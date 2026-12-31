import { Fragment } from 'react';
import { AdminTableEmptyState, StatusBadge, TableShell } from '../../components/ui';
import { formatAdminDateTime } from './adminFormatters';
import type { useHistorialAdmin } from './SuperAdminAuditTab';
import { filaAuditoria } from './formatoAuditoria';
import { c11, c131, c206, c212, c22, c224, c31, c40, c68 } from '../../components/ui/cls';

export function TablaAuditoria(estado: ReturnType<typeof useHistorialAdmin>) {
  const { logs, emptyState, isLoading } = estado;
  return (
    <>
      <TableShell
        caption="Bitácora cronológica de acciones administrativas en LibrePaq Pro"
        stickyHeader
        tableClassName="border-separate border-spacing-0"
        className="hidden md:block max-h-[65vh]"
      >
          <thead className={c68}>
            <tr>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 w-10"><span className="visually-hidden">Detalles</span></th>
              <th scope="col" className={c11}>Fecha / Hora</th>
              <th scope="col" className={c11}>Actor</th>
              <th scope="col" className={c11}>Acción</th>
              <th scope="col" className={c11}>Objetivo</th>
              <th scope="col" className={c11}>Resumen</th>
            </tr>
          </thead>
          <tbody className="text-slate-800">
            {isLoading && logs.length === 0 ? (
              [0, 1, 2, 3].map((idx) => (
                <tr key={idx} aria-hidden="true" className={c206}>
                  <td className="py-3 px-2.5 border-b border-slate-200"><div className="h-5 w-5 rounded bg-slate-200 mx-auto" /></td>
                  <td className={c40}><div className="h-3.5 w-28 rounded bg-slate-200" /></td>
                  <td className={c40}><div className="h-3.5 w-36 rounded bg-slate-200" /></td>
                  <td className={c40}><div className="h-5 w-28 rounded-full bg-slate-200" /></td>
                  <td className={c40}><div className="h-3.5 w-20 rounded bg-slate-200" /></td>
                  <td className={c40}><div className="h-3.5 w-48 rounded bg-slate-200" /></td>
                </tr>
              ))
            ) : logs.length === 0 ? (
              <AdminTableEmptyState colSpan={6} {...emptyState} />
            ) : (
              logs.map((entry) => {
                const { badge, summary, target, isExpanded, detailId, toggle, copy, details } = filaAuditoria(entry, estado, 'table');
                return (
                  <Fragment key={entry.id}>
                    <tr aria-label={`${badge.label} por ${entry.actorEmail}`} className="erp-virtual-row hover:bg-slate-50/80 transition">
                      <td className="py-2 px-2 text-center border-b border-slate-200">
                        {toggle}
                      </td>
                      <th scope="row" className="py-2.5 px-3.5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap text-left border-b border-slate-200">{formatAdminDateTime(entry.createdAt, true)}</th>
                      <td className={c212}>
                        <p className={c22}>{entry.actorEmail}</p>
                        {entry.actorUserId && <p className={c31}>{entry.actorUserId}</p>}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap border-b border-slate-200">
                        <span title={entry.action}>
                          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                        </span>
                      </td>
                      <td className={c212}>
                        <span className={c131}>{target}</span>
                        {entry.targetId && <p className={c31}>{entry.targetId}</p>}
                      </td>
                      <td className="py-2.5 px-3.5 max-w-md border-b border-slate-200"><p className="text-xs text-slate-700 line-clamp-2" title={summary}>{summary}</p></td>
                    </tr>
                    {isExpanded && (
                      <tr id={detailId} className="bg-slate-50/90">
                        <td colSpan={6} className="px-4 py-3 border-b border-slate-200">
                          <div className={c224}>
                            <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">Metadatos completos ({entry.action})</span>
                            {copy}
                          </div>
                          {details}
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
