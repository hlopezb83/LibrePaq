import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { Button, SectionCard, StatusBadge } from '../../../components/ui';
import type { useHistorialSat } from './SatRequestsHistoryCard';
import { SolicitudesSat } from './SolicitudesSat';
import { c169 } from '../../../components/ui/cls';

export function HistorialSatContenido(estado: NonNullable<ReturnType<typeof useHistorialSat>>) {
  const {
    satRequests, isOpen, setIsOpen, showAll, setShowAll, historyPanelId
  } = estado;

  return (
    <SectionCard
      as="div"
      className="p-0! rounded-xl! overflow-x-clip bg-slate-50/60! border-slate-200!"
      bodyClassName="mt-0!"
    >
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-100/80 transition">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          aria-controls={historyPanelId}
          className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className={c169}>
            <History className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold text-slate-800 truncate">
              Bitácora de Solicitudes y Descargas SAT
            </span>
            <StatusBadge tone="slate" shape="tag" className="shrink-0">
              {satRequests.length}
            </StatusBadge>
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-600 font-medium shrink-0">
            <span>{isOpen ? 'Ocultar' : 'Ver bitácora'}</span>
            {isOpen ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </div>
        </button>
      </div>

      {isOpen && (
        <div id={historyPanelId} className="p-3 sm:p-4 border-t border-slate-200 bg-white space-y-2.5">
          <p className="text-[11px] text-slate-600 leading-relaxed">
            Registro oficial de peticiones comunicadas con los Servicios Oficiales del SAT para
            esta empresa.
          </p>

          <SolicitudesSat estado={estado} />

          {satRequests.length > 10 && (
            <div className="flex justify-center pt-1">
              <Button variant="secondary" size="sm" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Mostrar últimas 10' : `Ver todas (${satRequests.length})`}
              </Button>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
