import { StatusBadge } from '../../components/ui';
import { EjemploPolizas } from './EjemploPolizas';
import { EjemploBoveda } from './EjemploBoveda';
import { EjemploBalanza } from './EjemploBalanza';

interface LandingInteractivePreviewProps {
  activePreviewTab: 'polizas' | 'boveda' | 'balanza' | 'fiscal';
}

export function LandingInteractivePreview({ activePreviewTab }: LandingInteractivePreviewProps) {
  return (
    <div className="p-3.5 sm:p-6 bg-white min-h-[300px] sm:min-h-[380px]">
      {activePreviewTab === 'polizas' && (
        <EjemploPolizas />
      )}

      {activePreviewTab === 'boveda' && (
        <EjemploBoveda />
      )}

      {activePreviewTab === 'balanza' && (
        <EjemploBalanza />
      )}

      {activePreviewTab === 'fiscal' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 sm:p-4 rounded-xl bg-blue-50/60 border border-blue-200">
            <div>
              <StatusBadge tone="amber" shape="tag" className="px-2 py-0.5 text-[11px]">
                HOJA DE TRABAJO DÍA 17 (PAGO PROVISIONAL)
              </StatusBadge>
              <p className="text-xs text-slate-600 mt-1">Cálculo de ISR provisional Art. 14 LISR e IVA definitivo mensual</p>
            </div>
            <StatusBadge tone="emerald" shape="tag" className="px-2.5 py-1 text-xs">
              INPC Actualizado: 138.412
            </StatusBadge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-600 uppercase font-semibold">Ingresos Nominales Acumulados</p>
              <p className="text-lg font-bold text-slate-900 mt-1 tabular-nums">$4,850,200.00</p>
              <p className="text-[11px] text-blue-700 mt-1 font-semibold">Coeficiente Utilidad: 0.1845</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-600 uppercase font-semibold">ISR a Enterar (Día 17)</p>
              <p className="text-lg font-bold text-amber-800 mt-1 tabular-nums">$42,358.57</p>
              <p className="text-[11px] text-slate-600 mt-1">Menos pagos previos: $226,100.00</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-600 uppercase font-semibold">IVA a Pagar / Saldo a Favor</p>
              <p className="text-lg font-bold text-emerald-700 mt-1 tabular-nums">$18,450.00</p>
              <p className="text-[11px] text-emerald-700 mt-1 font-semibold">Causado $96,000.00 - Acreditable $77,550.00</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
