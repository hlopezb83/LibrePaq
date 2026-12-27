import { Link } from '@tanstack/react-router';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Landmark, TrendingUp } from 'lucide-react';
import { KpiCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardClientPortalSectionProps } from './DashboardClientPortalSection';
import { c1, c111, c33, c53, c61 } from '../../components/ui/cls';

export function ResumenCliente({ kpis, mesActualNombre, proporcionGastoIngreso, margenOperativo, razonCoberturaBancos }: Pick<DashboardClientPortalSectionProps, 'kpis' | 'mesActualNombre' | 'proporcionGastoIngreso' | 'margenOperativo' | 'razonCoberturaBancos'>) {
  return (
    <section
      aria-label="Indicadores financieros ejecutivos"
      className={c111}
    >
      <KpiCard
        label="Ingresos del Periodo"
        value={formatCurrency(kpis.ingresosPeriodo)}
        icon={<ArrowUpRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="emerald"
        footer={<span className={c1}>Base 100% Ingresos ({mesActualNombre})</span>}
      />

      <KpiCard
        label="Costos y Gastos"
        value={formatCurrency(kpis.egresosPeriodo)}
        icon={<ArrowDownRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="default"
        footer={
          <span className={c1}>
            Absorción: <strong className={c33}>{proporcionGastoIngreso}%</strong> s/venta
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
            <div className={c53}>
              <span>
                Margen Neto:{' '}
                <strong className={`font-mono tabular-nums ${kpis.utilidadNeta >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>
                  {margenOperativo}%
                </strong>
              </span>
              <span className={c61}>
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
          <span className={c1}>
            Cobertura s/Pasivo:{' '}
            <strong className={c33}>
              {razonCoberturaBancos === 'S/D' ? 'S/D' : `${razonCoberturaBancos}x`}
            </strong>
          </span>
        }
      />
    </section>
  );
}
