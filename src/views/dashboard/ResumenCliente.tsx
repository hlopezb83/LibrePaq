import { Link } from '@tanstack/react-router';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Landmark, TrendingUp } from 'lucide-react';
import { KpiCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardClientPortalSectionProps } from './DashboardClientPortalSection';

export function ResumenCliente({ kpis, mesActualNombre, proporcionGastoIngreso, margenOperativo, razonCoberturaBancos }: Pick<DashboardClientPortalSectionProps, 'kpis' | 'mesActualNombre' | 'proporcionGastoIngreso' | 'margenOperativo' | 'razonCoberturaBancos'>) {
  return (
    <section
      aria-label="Indicadores financieros ejecutivos"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
    >
      <KpiCard
        label="Ingresos del Periodo"
        value={formatCurrency(kpis.ingresosPeriodo)}
        icon={<ArrowUpRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="emerald"
        footer={<span className="text-xs text-slate-600">Base 100% Ingresos ({mesActualNombre})</span>}
      />

      <KpiCard
        label="Costos y Gastos"
        value={formatCurrency(kpis.egresosPeriodo)}
        icon={<ArrowDownRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="default"
        footer={
          <span className="text-xs text-slate-600">
            Absorción: <strong className="font-mono tabular-nums text-slate-900">{proporcionGastoIngreso}%</strong> s/venta
          </span>
        }
      />

      <Link
        to="/reportes"
        search={{ tab: 'RESULTADOS' }}
        className="block min-w-0 rounded-2xl group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        <KpiCard
          label="Utilidad Neta"
          value={formatCurrency(kpis.utilidadNeta)}
          valueClassName={kpis.utilidadNeta >= 0 ? 'text-slate-900' : 'text-red-700'}
          icon={<TrendingUp className="w-4 h-4" aria-hidden="true" />}
          iconTone={kpis.utilidadNeta >= 0 ? 'blue' : 'red'}
          className="h-full group-hover:border-blue-500 group-hover:shadow-sm"
          footer={
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 text-xs text-slate-600">
              <span>
                Margen Neto:{' '}
                <strong className={`font-mono tabular-nums ${kpis.utilidadNeta >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>
                  {margenOperativo}%
                </strong>
              </span>
              <span className="text-[11px] font-semibold text-blue-700 inline-flex items-center gap-1 shrink-0">
                <span>Resultados</span>
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </span>
            </div>
          }
        />
      </Link>

      <KpiCard
        label="Efectivo en Bancos"
        value={formatCurrency(kpis.efectivoBancos)}
        icon={<Landmark className="w-4 h-4" aria-hidden="true" />}
        iconTone="blue"
        footer={
          <span className="text-xs text-slate-600">
            Cobertura s/Pasivo:{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {razonCoberturaBancos === 'S/D' ? 'S/D' : `${razonCoberturaBancos}x`}
            </strong>
          </span>
        }
      />
    </section>
  );
}
