import { Loader2 } from 'lucide-react';
import { AlertBanner, KpiCard } from '../../components/ui';
import type { Sat69BParseResult } from '../../shared/sat-69b';

export interface Importar69BStatusPanelsProps {
  parseError: string | null;
  isProcessing: boolean;
  syncProgress: { done: number; total: number } | null;
  syncPct: number;
  parseResult: Sat69BParseResult | null;
}

export function Importar69BStatusPanels({
  parseError,
  isProcessing,
  syncProgress,
  syncPct,
  parseResult
}: Importar69BStatusPanelsProps) {
  return (
    <>
      {parseError && (
        <AlertBanner tone="danger" liveMode="alert">
          {parseError}
        </AlertBanner>
      )}

      {isProcessing && (
        <div role="status" aria-live="polite" aria-busy="true" className="text-center py-2 text-slate-600 font-semibold">
          Procesando y clasificando registros oficiales del SAT...
        </div>
      )}

      {syncProgress && (
        <AlertBanner tone="blue" icon={<Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}>
          <div className="space-y-2 w-full">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span>
                Sincronizando en la nube ({syncProgress.done.toLocaleString()} / {syncProgress.total.toLocaleString()} RFCs)
              </span>
              <span className="font-mono tabular-nums text-xs">{syncPct}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={syncPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progreso de sincronización del padrón 69-B"
              className="w-full h-2 rounded-full bg-blue-100 overflow-hidden"
            >
              <div
                className="h-full bg-blue-700 w-full origin-left transition-transform duration-200 ease-[var(--ease-out)]"
                style={{ transform: `scaleX(${Math.min(1, Math.max(0, syncPct / 100))})` }}
              />
            </div>
          </div>
        </AlertBanner>
      )}

      {parseResult && !isProcessing && (
        <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2.5">
          <div className="font-bold text-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span>Resumen del Archivo Importado:</span>
            <span className="font-mono tabular-nums text-slate-900 font-bold">
              {parseResult.total.toLocaleString()} contribuyentes
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <KpiCard label="Definitivos" value={parseResult.definitivos.toLocaleString()} tone="red" className="p-2.5 sm:p-2.5" />
            <KpiCard label="Presuntos" value={parseResult.presuntos.toLocaleString()} tone="amber" className="p-2.5 sm:p-2.5" />
            <KpiCard label="Desvirtuados" value={parseResult.desvirtuados.toLocaleString()} tone="blue" className="p-2.5 sm:p-2.5" />
            <KpiCard label="Sentencia Fav." value={parseResult.favorables.toLocaleString()} tone="emerald" className="p-2.5 sm:p-2.5" />
          </div>
        </div>
      )}
    </>
  );
}
