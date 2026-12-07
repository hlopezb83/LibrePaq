import { EmptyState, LoadingState, SectionCard, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import type { AdminSatHealthResponse } from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';
import { SatCompanyRfcCell } from './AdminSatFielTable';

function getRequestStatusTone(estado: string): BadgeTone {
  const lower = estado.toLowerCase();
  if (lower.includes('termin') || lower.includes('complet') || lower === '3') return 'emerald';
  if (lower.includes('error') || lower.includes('rechaz') || lower.includes('fall') || lower === '4' || lower === '5') {
    return 'red';
  }
  return 'amber';
}

interface AdminSatRequestsTableProps {
  recentRequests?: AdminSatHealthResponse['recentRequests'];
  isLoading: boolean;
  onInspectCompanyRfc?: (rfc: string) => void;
}

export function AdminSatRequestsTable({ recentRequests, isLoading, onInspectCompanyRfc }: AdminSatRequestsTableProps) {
  return (
    <SectionCard
      as="div"
      title="Solicitudes de Descarga Masiva Recientes"
      subtitle="Últimas peticiones enviadas al WebService del SAT"
      bodyClassName="mt-3"
    >
      <TableShell
        caption="Solicitudes recientes al servicio de descarga masiva del SAT"
        stickyHeader
        maxHeightClassName="max-h-[55vh]"
        isEmpty={!recentRequests || recentRequests.length === 0}
        emptyState={
          isLoading ? (
            <LoadingState title="Cargando solicitudes recientes..." />
          ) : (
            <EmptyState
              variant="dashed"
              tone="slate"
              title="Sin solicitudes SAT recientes"
              description="No hay solicitudes SAT recientes registradas."
            />
          )
        }
        className="border border-slate-200 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        tableClassName="text-xs border-separate border-spacing-0"
      >
        <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 font-semibold uppercase tracking-wider text-[11px]">
          <tr>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Empresa / RFC</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Tipo</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Estado</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Código / Mensaje SAT</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">CFDIs</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">Fecha</th>
          </tr>
        </thead>
        <tbody className="text-slate-800">
          {(recentRequests ?? []).map((req) => (
            <tr key={req.id} className="erp-virtual-row hover:bg-slate-50/80">
              <SatCompanyRfcCell companyName={req.companyName} companyRfc={req.companyRfc} onInspectCompanyRfc={onInspectCompanyRfc} />
              <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 border-b border-slate-200">{req.tipoSolicitud}</td>
              <td className="py-2.5 px-3.5 border-b border-slate-200">
                <StatusBadge tone={getRequestStatusTone(req.estadoSolicitud)}>
                  {req.estadoSolicitud}
                </StatusBadge>
              </td>
              <td className="py-2.5 px-3.5 max-w-xs border-b border-slate-200">
                <span className="font-mono font-bold text-slate-900 mr-1.5">{req.codigoEstadoSat || '—'}</span>
                <span className="text-[11px] text-slate-700 line-clamp-2" title={req.mensajeSat}>
                  {req.mensajeSat || 'Sin mensaje adicional'}
                </span>
              </td>
              <td className="py-2.5 px-3.5 text-right font-semibold font-mono tabular-nums border-b border-slate-200">{req.cfdisDescargados.toLocaleString('es-MX')}</td>
              <td className="py-2.5 px-3.5 text-right text-slate-700 whitespace-nowrap border-b border-slate-200">{formatAdminDateTime(req.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </TableShell>
    </SectionCard>
  );
}
