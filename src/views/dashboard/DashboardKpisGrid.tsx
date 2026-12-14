import { Link } from '@tanstack/react-router';
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardSummary } from '../../shared/types';
import { IndicadoresOperativos } from './IndicadoresOperativos';

export interface DashboardKpisGridProps {
  kpis: DashboardSummary['kpis'];
  mesActualNombre: string;
  activeCompanyId: string;
  proporcionGastoIngreso: string;
  margenOperativo: string;
  razonCoberturaBancos: string;
  onOpenLedger: (id: string) => void;
}

export function DashboardKpisGrid({
  kpis,
  mesActualNombre,
  activeCompanyId,
  proporcionGastoIngreso,
  margenOperativo,
  razonCoberturaBancos,
  onOpenLedger
}: DashboardKpisGridProps) {
  return (
    <>
      {/* Tarjetas de KPIs Principales con Razones Financieras e Hipervínculo a Libro Mayor */}
      <IndicadoresOperativos kpis={kpis} mesActualNombre={mesActualNombre} activeCompanyId={activeCompanyId} onOpenLedger={onOpenLedger} proporcionGastoIngreso={proporcionGastoIngreso} margenOperativo={margenOperativo} razonCoberturaBancos={razonCoberturaBancos} />

      {/* Cédula Rápida de Posición Financiera y Estatus Fiscal SAT */}
      <SectionCard bodyClassName="mt-0!" className="text-xs">
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-0 sm:divide-x divide-slate-200">
          <button
            type="button"
            onClick={() => onOpenLedger(`${activeCompanyId}_105-00-000`)}
            title="Consultar auxiliar de Clientes en Libro Mayor"
            className="min-w-0 text-left space-y-1 hover:bg-slate-50 rounded-lg p-1.5 sm:pr-3 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">
              Cuentas por Cobrar (Clientes)
            </span>
            <div className="font-mono font-bold text-sm tabular-nums break-words text-slate-900">
              {formatCurrency(kpis.cuentasPorCobrar)}
            </div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver auxiliar</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenLedger(`${activeCompanyId}_201-00-000`)}
            title="Consultar auxiliar de Proveedores en Libro Mayor"
            className="min-w-0 text-left space-y-1 border-t border-slate-100 pt-2 min-[420px]:border-t-0 min-[420px]:pt-0 p-1.5 sm:px-3 hover:bg-slate-50 rounded-lg transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">
              Cuentas por Pagar (Proveedores)
            </span>
            <div className="font-mono font-bold text-sm tabular-nums break-words text-slate-900">
              {formatCurrency(kpis.cuentasPorPagar)}
            </div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver auxiliar</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </button>

          <Link
            to="/fiscal-bancos"
            search={{ tab: 'DIA17' }}
            title="Abrir Cédula Fiscal Día 17 e impuestos mensuales ante el SAT"
            className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:px-3 block hover:bg-slate-50 rounded-lg transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">
              IVA Neto del Mes (SAT)
            </span>
            <div
              className={`flex flex-wrap items-baseline gap-1 font-bold text-sm break-words ${
                kpis.ivaPorPagarNeto > 0
                  ? 'text-amber-800'
                  : kpis.ivaPorPagarNeto < 0
                  ? 'text-emerald-800'
                  : 'text-slate-700'
              }`}
            >
              <span className="font-mono tabular-nums">
                {formatCurrency(Math.abs(kpis.ivaPorPagarNeto))}
              </span>
              <span className="text-xs font-semibold">
                {kpis.ivaPorPagarNeto > 0
                  ? '(A Cargo)'
                  : kpis.ivaPorPagarNeto < 0
                  ? '(A Favor)'
                  : '(En ceros)'}
              </span>
            </div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cédula Día 17</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>

          <div className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:pl-3">
            <span className="text-xs uppercase font-bold text-slate-600 block">
              Bóveda Digital ADD
            </span>
            <div className="font-mono font-bold text-sm tabular-nums text-slate-900">
              {kpis.cfdisTotalesPeriodo}{' '}
              {kpis.cfdisTotalesPeriodo === 1 ? 'CFDI Registrado' : 'CFDIs Registrados'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 text-xs">
              {kpis.cfdisTotalesPeriodo === 0 ? (
                <StatusBadge tone="slate">Sin CFDIs en el periodo</StatusBadge>
              ) : kpis.cfdisPendientesContabilizar === 0 ? (
                <StatusBadge
                  tone="emerald"
                  icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
                >
                  100% Contabilizado
                </StatusBadge>
              ) : (
                <StatusBadge
                  tone="amber"
                  icon={<AlertTriangle className="w-3 h-3" aria-hidden="true" />}
                >
                  {kpis.cfdisPendientesContabilizar} por Contabilizar
                </StatusBadge>
              )}
              <Link
                to="/add"
                className="text-blue-700 hover:underline font-semibold ml-auto inline-flex items-center gap-0.5 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <span>Bóveda</span>
                <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </SectionCard>
    </>
  );
}
