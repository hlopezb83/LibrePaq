import { BarChart3 } from 'lucide-react';
import { EmptyState, SectionCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardSummary } from '../../shared/types';

export interface DashboardTrendSectionProps {
  companyYear: number;
  currentPeriod: number;
  monthlyTrend: DashboardSummary['monthlyTrend'];
  maxBar: number;
  onUpdatePeriod: (year: number, period: number) => void;
}

function formatCompactCurrency(val: number): string {
  if (val === 0) return '$0';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1).replace(/\.0$/, '')}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

export function DashboardTrendSection({
  companyYear,
  currentPeriod,
  monthlyTrend,
  maxBar,
  onUpdatePeriod
}: DashboardTrendSectionProps) {
  const hasTrendData = monthlyTrend.some((m) => m.ingresos > 0 || m.egresos > 0);
  const midBar = Math.round(maxBar / 2);
  const isCierreAnual = currentPeriod === 13;
  const activeItem = isCierreAnual
    ? undefined
    : (monthlyTrend.find((m) => m.periodo === currentPeriod) ?? monthlyTrend[0]);
  const activeNeto = activeItem ? activeItem.ingresos - activeItem.egresos : 0;

  return (
    <SectionCard
      className="lg:col-span-5 flex flex-col justify-between min-w-0"
      bodyClassName="flex-1 flex flex-col justify-between"
      title="Evolución Ingresos vs Egresos"
      subtitle={`Haz clic en cualquier mes para cambiar de periodo (${companyYear})`}
      actions={
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="flex items-center gap-1.5 text-slate-800">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" aria-hidden="true" />
            Ingresos
          </span>
          <span className="flex items-center gap-1.5 text-slate-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-500 inline-block" aria-hidden="true" />
            Egresos
          </span>
        </div>
      }
    >
      <div>
        {!hasTrendData ? (
          <EmptyState
            variant="dashed"
            tone="slate"
            icon={<BarChart3 className="w-5 h-5" aria-hidden="true" />}
            title={`Sin movimientos registrados en ${companyYear}`}
            description="Contabiliza tus CFDIs o captura pólizas para visualizar el comparativo mensual de ingresos y egresos."
          />
        ) : (
          <div className="space-y-2.5">
            <div
              tabIndex={0}
              role="region"
              aria-label={`Gráfica mensual de ingresos y egresos ${companyYear}`}
              className="w-full max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded-lg"
            >
              <div className="relative h-60 w-full min-w-[420px] flex items-end justify-between gap-0.5 sm:gap-1 pt-20 pb-2 pl-10 sm:pl-14 pr-1 border-b border-slate-200">
                {/* Líneas horizontales de referencia y escala Y */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-20 bottom-7 flex flex-col justify-between"
                >
                  {[maxBar, midBar, 0].map((val, i) => (
                    <div key={i} className="relative w-full">
                      <span className="absolute -top-2 left-0 w-9 sm:w-12 text-right text-[11px] font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatCompactCurrency(val)}
                      </span>
                      <div className="ml-10 sm:ml-14 border-b border-dashed border-slate-200" />
                    </div>
                  ))}
                </div>

                {monthlyTrend.map((item, idx) => {
                  const ingHeight =
                    item.ingresos > 0 ? Math.max(6, Math.round((item.ingresos / maxBar) * 124)) : 2;
                  const egrHeight =
                    item.egresos > 0 ? Math.max(6, Math.round((item.egresos / maxBar) * 124)) : 2;
                  const isCurrent = item.periodo === currentPeriod;
                  const utilMes = item.ingresos - item.egresos;
                  const tooltipPos =
                    idx <= 1
                      ? 'left-0'
                      : idx >= monthlyTrend.length - 2
                      ? 'right-0'
                      : 'left-1/2 -translate-x-1/2';
                  return (
                    <button
                      key={item.periodo}
                      type="button"
                      aria-pressed={isCurrent}
                      onClick={() => onUpdatePeriod(companyYear, item.periodo)}
                      aria-label={`Cambiar a ${item.mesNombre}: Ingresos ${formatCurrency(
                        item.ingresos
                      )}, Egresos ${formatCurrency(item.egresos)}`}
                      className={`relative z-10 flex-1 min-w-0 flex flex-col items-center gap-1.5 py-1 rounded-lg group cursor-pointer transition ${
                        isCurrent
                          ? 'bg-blue-50/80 ring-1 ring-blue-300'
                          : 'hover:bg-slate-100/70'
                      }`}
                    >
                      {/* Tooltip flotante en Hover o Foco */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity absolute bottom-full mb-1.5 ${tooltipPos} z-20 bg-white text-slate-900 text-[11px] font-mono tabular-nums rounded-lg px-2.5 py-1.5 shadow-lg whitespace-nowrap border border-slate-300`}
                      >
                        <div className="text-blue-700 font-semibold">
                          Ing: {formatCurrency(item.ingresos)}
                        </div>
                        <div className="text-slate-600">Egr: {formatCurrency(item.egresos)}</div>
                        <div
                          className={`border-t border-slate-200 pt-0.5 mt-0.5 font-bold ${
                            utilMes >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          Neto: {formatCurrency(utilMes)}
                        </div>
                      </div>

                      <div
                        className="w-full flex items-end justify-center gap-0.5 h-32"
                        aria-hidden="true"
                      >
                        <div
                          style={{ height: `${ingHeight}px` }}
                          className={`w-1.5 sm:w-2.5 rounded-t-xs transition-colors duration-150 ${
                            isCurrent
                              ? 'bg-blue-700'
                              : 'bg-blue-600/80 group-hover:bg-blue-700'
                          }`}
                        />
                        <div
                          style={{ height: `${egrHeight}px` }}
                          className={`w-1.5 sm:w-2.5 rounded-t-xs transition-colors duration-150 ${
                            isCurrent
                              ? 'bg-slate-700'
                              : 'bg-slate-500 group-hover:bg-slate-700'
                          }`}
                        />
                      </div>
                      <span
                        className={`text-[11px] font-mono whitespace-nowrap ${
                          isCurrent ? 'font-bold text-blue-800' : 'text-slate-600'
                        }`}
                      >
                        {item.mesNombre.slice(0, 3)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {isCierreAnual ? (
              <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-amber-950">
                  Periodo activo: Cierre Anual (P13) {companyYear}
                </span>
                <span className="text-amber-900">
                  La gráfica muestra los 12 meses ordinarios (Ene–Dic {companyYear}).
                </span>
              </div>
            ) : activeItem && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-800">
                  Periodo activo: {activeItem.mesNombre} {companyYear}
                </span>
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span className="text-blue-800">
                    Ing: <strong>{formatCurrency(activeItem.ingresos)}</strong>
                  </span>
                  <span className="text-slate-700">
                    Egr: <strong>{formatCurrency(activeItem.egresos)}</strong>
                  </span>
                  <span
                    className={
                      activeNeto >= 0 ? 'text-emerald-800 font-bold' : 'text-red-700 font-bold'
                    }
                  >
                    Neto: {formatCurrency(activeNeto)}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="visually-hidden">
          <TableShell caption={`Evolución mensual de ingresos y egresos ${companyYear}`}>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col">Ingresos</th>
                <th scope="col">Egresos</th>
                <th scope="col">Resultado Neto</th>
              </tr>
            </thead>
            <tbody>
              {monthlyTrend.map((item) => (
                <tr key={item.periodo}>
                  <th scope="row">{item.mesNombre}</th>
                  <td>{formatCurrency(item.ingresos)}</td>
                  <td>{formatCurrency(item.egresos)}</td>
                  <td>{formatCurrency(item.ingresos - item.egresos)}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        </div>
      </div>
    </SectionCard>
  );
}
