import { Link } from '@tanstack/react-router';
import { ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, Landmark, TrendingUp } from 'lucide-react';
import { KpiCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardSummary } from '../../shared/types';
import { c0, c1, c111, c33, c53, c61 } from '../../components/ui/cls';

export interface ResumenFinanciero {
  kpis: DashboardSummary['kpis'];
  mesActualNombre: string;
  proporcionGastoIngreso: string;
  margenOperativo: string;
  razonCoberturaBancos: string;
}

export function IndicadoresFinancieros({ datos, abrirAuxiliar }: {
  datos: ResumenFinanciero;
  abrirAuxiliar?: (codigo: string) => void;
}) {
  const { kpis, mesActualNombre, proporcionGastoIngreso, margenOperativo, razonCoberturaBancos } = datos;
  const auxiliar = (codigo: string) => abrirAuxiliar ? () => abrirAuxiliar(codigo) : undefined;

  function pie(contenido: React.ReactNode) {
    if (!abrirAuxiliar) return <span className={c1}>{contenido}</span>;
    return (
      <div className={c53}>
        <span className="min-w-0">{contenido}</span>
        <span className={c61}>
          <BookOpen className="w-3 h-3" aria-hidden="true" />
          Auxiliar
        </span>
      </div>
    );
  }

  return (
    <section
      aria-label={abrirAuxiliar ? 'Indicadores financieros principales' : 'Indicadores financieros ejecutivos'}
      className={c111}
    >
      <KpiCard
        label="Ingresos del Periodo"
        value={formatCurrency(kpis.ingresosPeriodo)}
        icon={<ArrowUpRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="emerald"
        onClick={auxiliar('400-00-000')}
        footer={pie(<>Base 100% Ingresos ({mesActualNombre})</>)}
      />
      <KpiCard
        label="Costos y Gastos"
        value={formatCurrency(kpis.egresosPeriodo)}
        icon={<ArrowDownRight className="w-4 h-4" aria-hidden="true" />}
        iconTone="default"
        onClick={auxiliar('600-00-000')}
        footer={pie(<>Absorción: <strong className={c33}>{proporcionGastoIngreso}%</strong> s/venta</>)}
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
              <span className={abrirAuxiliar ? 'min-w-0' : undefined}>
                Margen Neto:{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    kpis.utilidadNeta >= 0 ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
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
        onClick={auxiliar('102-00-000')}
        footer={pie(<>Cobertura s/Pasivo:{' '}
          <strong className={c33}>{razonCoberturaBancos === 'S/D' ? 'S/D' : `${razonCoberturaBancos}x`}</strong>
        </>)}
      />
    </section>
  );
}

export function IvaDelMes({ importe, wrap }: { importe: number; wrap?: boolean }) {
  const color = importe > 0 ? 'text-amber-800' : importe < 0 ? 'text-emerald-800' : 'text-slate-700';
  return (
    <div className={`flex flex-wrap items-baseline gap-1 font-bold text-sm ${wrap ? 'break-words ' : ''}${color}`}>
      <span className={c0}>{formatCurrency(Math.abs(importe))}</span>
      <span className="text-xs font-semibold">
        {importe > 0 ? '(A Cargo)' : importe < 0 ? '(A Favor)' : '(En ceros)'}
      </span>
    </div>
  );
}
