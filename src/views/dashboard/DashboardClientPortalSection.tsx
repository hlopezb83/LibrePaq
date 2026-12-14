import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { SectionCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardSummary } from '../../shared/types';
import { ResumenCliente } from './ResumenCliente';
import { AccesosCliente } from './AccesosCliente';

export interface DashboardClientPortalSectionProps {
  kpis: DashboardSummary['kpis'];
  mesActualNombre: string;
  proporcionGastoIngreso: string;
  margenOperativo: string;
  razonCoberturaBancos: string;
  onOpenDeliverables: () => void;
}

export function DashboardClientPortalSection({
  kpis,
  mesActualNombre,
  proporcionGastoIngreso,
  margenOperativo,
  razonCoberturaBancos,
  onOpenDeliverables
}: DashboardClientPortalSectionProps) {
  return (
    <div className="space-y-4">
      <ResumenCliente kpis={kpis} mesActualNombre={mesActualNombre} proporcionGastoIngreso={proporcionGastoIngreso} margenOperativo={margenOperativo} razonCoberturaBancos={razonCoberturaBancos} />

      <SectionCard bodyClassName="mt-0!" className="text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x divide-slate-200">
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'CXC_CXP' }}
            title="Abrir Cartera de Cuentas por Cobrar (PPD)"
            className="min-w-0 space-y-1 p-1.5 sm:pr-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">Cuentas por Cobrar (Clientes)</span>
            <div className="font-mono font-bold text-sm tabular-nums text-slate-900">{formatCurrency(kpis.cuentasPorCobrar)}</div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cartera CxC</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'CXC_CXP' }}
            title="Abrir Cartera de Cuentas por Pagar (PPD)"
            className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:px-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">Cuentas por Pagar (Proveedores)</span>
            <div className="font-mono font-bold text-sm tabular-nums text-slate-900">{formatCurrency(kpis.cuentasPorPagar)}</div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cartera CxP</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'PAPEL_DIA_17' }}
            title="Abrir Cédula de Impuestos Día 17 (Solo Lectura)"
            className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:pl-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-xs uppercase font-bold text-slate-600 block">IVA Neto del Mes (SAT)</span>
            <div className={`flex flex-wrap items-baseline gap-1 font-bold text-sm ${kpis.ivaPorPagarNeto > 0 ? 'text-amber-800' : kpis.ivaPorPagarNeto < 0 ? 'text-emerald-800' : 'text-slate-700'}`}>
              <span className="font-mono tabular-nums">{formatCurrency(Math.abs(kpis.ivaPorPagarNeto))}</span>
              <span className="text-xs font-semibold">
                {kpis.ivaPorPagarNeto > 0 ? '(A Cargo)' : kpis.ivaPorPagarNeto < 0 ? '(A Favor)' : '(En ceros)'}
              </span>
            </div>
            <span className="text-xs text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cédula Día 17</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
        </div>
      </SectionCard>

      <AccesosCliente mesActualNombre={mesActualNombre} onOpenDeliverables={onOpenDeliverables} />
    </div>
  );
}
