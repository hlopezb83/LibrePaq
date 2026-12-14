import { formatCurrency } from '../../../lib/formatters';
import type { prepararFlujosNif } from './DeliverableNifSummaryDoc';

type Estado = ReturnType<typeof prepararFlujosNif>;

type Props = {
  estado: Estado;
};

export function EfectivoDelPeriodo({
  estado
}: Props) {
  const {
    cashFlow, cashFlowWindowLabel, provisionIsr
  } = estado;
  return (
    <section className="border border-slate-200 rounded-lg overflow-hidden text-xs">
      <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900 flex flex-wrap justify-between gap-2">
        <span>1. Estado de Flujos de Efectivo — Método Indirecto (NIF B-2)</span>
        <span className="font-normal text-slate-600">{cashFlowWindowLabel}</span>
      </div>
      <div className="p-3 space-y-3 font-mono tabular-nums">
        <div className="space-y-1">
          <div className="text-[11px] font-sans font-bold uppercase tracking-wider text-blue-900">
            Actividades de Operación
          </div>
          {Math.abs(provisionIsr) >= 0.01 && (
            <div className="flex justify-between text-[11px] text-slate-600 bg-slate-50 px-2 py-0.5 rounded">
              <span className="font-sans">
                Utilidad Neta ({formatCurrency(cashFlow.utilidadNeta)}) + Provisión ISR del Periodo
              </span>
              <span>+{formatCurrency(provisionIsr)}</span>
            </div>
          )}
          {cashFlow.actividadesOperacion.map((item) => (
            <div key={`${item.code}-${item.label}`} className="flex justify-between gap-2">
              <span className="font-sans text-slate-700">
                <span className="font-mono text-[11px] text-slate-600 mr-1.5">{item.satReference ?? item.code}</span>
                {item.label}
              </span>
              <span className={item.amount < 0 ? 'text-red-700' : ''}>{formatCurrency(item.amount)}</span>
            </div>
          ))}
          <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
            <span className="font-sans text-slate-900">Flujo Neto de Actividades de Operación</span>
            <span>{formatCurrency(cashFlow.flujoNetoOperacion)}</span>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-sans font-bold uppercase tracking-wider text-blue-900">
            Actividades de Inversión
          </div>
          {cashFlow.actividadesInversion.length === 0 ? (
            <div className="font-sans text-slate-600 italic">Sin movimientos de inversión en el periodo.</div>
          ) : (
            cashFlow.actividadesInversion.map((item) => (
              <div key={`${item.code}-${item.label}`} className="flex justify-between gap-2">
                <span className="font-sans text-slate-700">
                  <span className="font-mono text-[11px] text-slate-600 mr-1.5">{item.satReference ?? item.code}</span>
                  {item.label}
                </span>
                <span className={item.amount < 0 ? 'text-red-700' : ''}>{formatCurrency(item.amount)}</span>
              </div>
            ))
          )}
          <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
            <span className="font-sans text-slate-900">Flujo Neto de Actividades de Inversión</span>
            <span>{formatCurrency(cashFlow.flujoNetoInversion)}</span>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-sans font-bold uppercase tracking-wider text-blue-900">
            Actividades de Financiamiento
          </div>
          {cashFlow.actividadesFinanciamiento.length === 0 ? (
            <div className="font-sans text-slate-600 italic">Sin movimientos de financiamiento en el periodo.</div>
          ) : (
            cashFlow.actividadesFinanciamiento.map((item) => (
              <div key={`${item.code}-${item.label}`} className="flex justify-between gap-2">
                <span className="font-sans text-slate-700">
                  <span className="font-mono text-[11px] text-slate-600 mr-1.5">{item.satReference ?? item.code}</span>
                  {item.label}
                </span>
                <span className={item.amount < 0 ? 'text-red-700' : ''}>{formatCurrency(item.amount)}</span>
              </div>
            ))
          )}
          <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
            <span className="font-sans text-slate-900">Flujo Neto de Actividades de Financiamiento</span>
            <span>{formatCurrency(cashFlow.flujoNetoFinanciamiento)}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t-2 border-slate-800 font-bold text-slate-900">
          <div>Variación: {formatCurrency(cashFlow.variacionNetaEfectivo)}</div>
          <div className="sm:text-center">Inicial (101-103): {formatCurrency(cashFlow.efectivoInicial)}</div>
          <div className="sm:text-right text-blue-900">Final: {formatCurrency(cashFlow.efectivoFinal)}</div>
        </div>
      </div>
    </section>
  );
}
