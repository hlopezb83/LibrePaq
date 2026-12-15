import { Check, Copy, Server } from 'lucide-react';
import { EmptyState, IconButton, SectionCard, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatShortDate } from '../../lib/formatters';

function getSoapStatusTone(estado: string): BadgeTone {
  const upper = estado.trim().toUpperCase();
  if (/TERMINADA|COMPLETADA|DESCARGADA|ACEPTADA|VERIFICADA/.test(upper)) return 'emerald';
  if (/ERROR|RECHAZADA|FALLIDA|VENCIDA|CANCELADA/.test(upper)) return 'red';
  if (/PENDIENTE|PROCESO|SOLICITADA|EN_ESPERA/.test(upper)) return 'amber';
  return 'blue';
}

export interface SoapHistoryItem {
  id: string;
  idSolicitudSat?: string;
  tipoSolicitud: string;
  fechaInicial: string;
  fechaFinal: string;
  estadoSolicitud: string;
  createdAt: string;
}

interface AjustesSoapHistoryCardProps {
  companyRfc: string;
  soapRequests?: SoapHistoryItem[];
}

export function AjustesSoapHistoryCard({
  companyRfc,
  soapRequests
}: AjustesSoapHistoryCardProps) {
  const { copiedKey, copy } = useCopyToClipboard<string>(2000);

  return (
    <SectionCard as="div" bodyClassName="space-y-3">
      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
        <Server className="w-4 h-4 text-blue-700" aria-hidden="true" />
        Historial de Descargas del SAT con e.firma
      </h3>
      <TableShell
        caption={`Historial de descargas masivas del SAT con e.firma para ${companyRfc}`}
        stickyHeader
        isEmpty={!soapRequests || soapRequests.length === 0}
        emptyState={
          <EmptyState
            variant="dashed"
            tone="slate"
            icon={<Server className="w-5 h-5" aria-hidden="true" />}
            title="Sin solicitudes de descarga masiva"
            description={`No hay solicitudes de descarga masiva pendientes ante el SAT para ${companyRfc}.`}
          />
        }
        className="rounded-xl border border-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600"
        tableClassName="text-xs"
      >
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
            <th scope="col" className="py-2 px-2.5">Folio SAT</th>
            <th scope="col" className="py-2 px-2.5">Tipo</th>
            <th scope="col" className="py-2 px-2.5">Periodo</th>
            <th scope="col" className="py-2 px-2.5">Estado</th>
            <th scope="col" className="py-2 px-2.5">Fecha</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(soapRequests ?? []).map((req) => {
            const folioFull = req.idSolicitudSat || '';
            const copied = copiedKey === folioFull;
            return (
              <tr
                key={req.id}
                aria-label={`Solicitud SAT ${folioFull}, tipo ${req.tipoSolicitud}, estado ${req.estadoSolicitud}`}
              >
                <th scope="row" className="py-2 px-2.5 font-mono font-normal text-slate-900 whitespace-nowrap text-left">
                  <div className="inline-flex items-center gap-1.5">
                    <span title={folioFull}>
                      {req.idSolicitudSat ? `${req.idSolicitudSat.slice(0, 16)}…` : 'Sin folio SAT'}
                    </span>
                    {folioFull && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => void copy(folioFull, folioFull)}
                        ariaLabel={`Copiar folio SAT ${folioFull}`}
                        title={copied ? 'Folio SAT copiado' : 'Copiar folio completo de solicitud SAT'}
                        className="text-slate-600 hover:text-blue-700 hover:bg-blue-50"
                        icon={
                          copied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          )
                        }
                      />
                    )}
                  </div>
                </th>
                <td className="py-2 px-2.5">{req.tipoSolicitud}</td>
                <td className="py-2 px-2.5 font-mono tabular-nums text-[11px] whitespace-nowrap">
                  {req.fechaInicial} / {req.fechaFinal}
                </td>
                <td className="py-2 px-2.5">
                  <StatusBadge tone={getSoapStatusTone(req.estadoSolicitud)}>{req.estadoSolicitud}</StatusBadge>
                </td>
                <td className="py-2 px-2.5 text-slate-600 whitespace-nowrap">
                  {formatShortDate(req.createdAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </TableShell>
    </SectionCard>
  );
}
