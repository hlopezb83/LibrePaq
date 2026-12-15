import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Clock, Copy, XCircle } from 'lucide-react';
import { IconButton, StatusBadge } from '../../../components/ui';
import { describeSatResult } from '../../../shared/sat-download-feedback';
import { translateSatErrorCode } from './satErrorTranslator';
import { getSatTipoSolicitudLabel } from './satTipoLabels';
import type { useHistorialSat } from './SatRequestsHistoryCard';

type Estado = NonNullable<ReturnType<typeof useHistorialSat>>;

type Props = {
  estado: Estado;
};

export function SolicitudesSat({
  estado
}: Props) {
  const {
    visibleRequests, handleCopy, isRegimen605
  } = estado;
  return (
    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden font-mono text-xs">
      {visibleRequests.map((r) => {
        const isDone = r.estadoSolicitud === 'TERMINADA';
        const isPartial =
          r.estadoSolicitud === 'PARCIAL' || r.estadoSolicitud === 'ERROR_LIMITE';
        const isError = r.estadoSolicitud === 'ERROR';
        const isPending =
          r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO';
        const translated = isError
          ? translateSatErrorCode(r.codigoEstadoSat, r.mensajeSat)
          : null;

        return (
          <div
            key={r.id}
            className="p-3 flex flex-col md:flex-row md:items-center justify-between gap-2 hover:bg-slate-50/80 transition"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 font-sans text-xs">
                  {r.tipoSolicitud === 'EMITIDOS' ? (
                    <ArrowUpRight
                      className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowDownLeft
                      className="w-3.5 h-3.5 text-blue-700 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  {getSatTipoSolicitudLabel(r.tipoSolicitud, isRegimen605)}
                </span>
                <span className="text-slate-600" aria-hidden="true">
                  •
                </span>
                <span className="text-slate-600 text-[11px]">
                  {r.fechaInicial} al {r.fechaFinal}
                </span>
              </div>

              {r.idSolicitudSat ? (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <span>Folio:</span>
                  <strong
                    className="text-slate-800 truncate max-w-[140px] sm:max-w-[200px]"
                    title={r.idSolicitudSat}
                  >
                    {r.idSolicitudSat}
                  </strong>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    onClick={() => handleCopy(r.idSolicitudSat)}
                    ariaLabel={`Copiar folio SAT ${r.idSolicitudSat}`}
                    title="Copiar Folio SAT"
                    className="text-slate-600 hover:text-slate-900"
                    icon={<Copy className="w-3 h-3" aria-hidden="true" />}
                  />
                </div>
              ) : <span>Sin folio SAT</span>}
            </div>

            <div className="flex items-center gap-2 shrink-0 self-start md:self-center font-sans flex-wrap">
              {isDone && (r.cfdisDescargados || 0) > 0 && (
                <StatusBadge
                  tone="emerald"
                  icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  {r.cfdisDescargados} XMLs integrados
                </StatusBadge>
              )}

              {isDone && (!r.cfdisDescargados || r.cfdisDescargados === 0) && (
                <StatusBadge tone="slate">{describeSatResult(r)}</StatusBadge>
              )}

              {isPartial && (
                <div className="flex flex-col items-start md:items-end gap-0.5">
                  <span title={r.mensajeSat}>
                    <StatusBadge
                      tone="amber"
                      icon={<XCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      {r.cfdisDescargados || 0} XMLs (Parcial)
                    </StatusBadge>
                  </span>
                  {r.mensajeSat && (
                    <span className="text-[11px] text-amber-900 font-sans max-w-xs md:text-right">
                      {r.mensajeSat}
                    </span>
                  )}
                </div>
              )}

              {isPending && (
                <div className="flex items-center gap-1.5">
                  <StatusBadge
                    tone="blue"
                    icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    En proceso SAT
                  </StatusBadge>
                </div>
              )}

              {isError && translated && (
                <span title={r.mensajeSat || translated.explanation}>
                  <StatusBadge
                    tone="amber"
                    icon={<XCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {translated.shortLabel}
                  </StatusBadge>
                </span>
              )}

              <span className="text-[11px] text-slate-600 font-mono hidden sm:inline tabular-nums">
                {r.createdAt?.slice(5, 16).replace('T', ' ')}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
