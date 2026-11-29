import { Link } from '@tanstack/react-router';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  Printer,
  Scale,
  TrendingUp,
  Wallet
} from 'lucide-react';
import { Button, KpiCard, SectionCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DashboardSummary } from '../../shared/types';

interface PortalShortcutItem {
  to: '/reportes' | '/fiscal-bancos';
  tab: string;
  title: string;
  description: string;
  icon: typeof TrendingUp;
}

const PORTAL_SHORTCUTS: readonly PortalShortcutItem[] = [
  { to: '/reportes', tab: 'RESULTADOS', title: 'Estado de Resultados', description: 'Ingresos, costos, gastos y utilidad (NIF B-3)', icon: TrendingUp },
  { to: '/reportes', tab: 'BALANCE', title: 'Balance General', description: 'Situación financiera NIF B-6', icon: Scale },
  { to: '/reportes', tab: 'FLUJOS_CAPITAL', title: 'Flujos y Capital (NIF)', description: 'Flujos NIF B-2, cambios en capital y carpeta de cierre', icon: FileSpreadsheet },
  { to: '/fiscal-bancos', tab: 'CXC_CXP', title: 'Cartera CxC / CxP', description: 'Saldos pendientes PPD, antigüedad y estados de cuenta', icon: Wallet },
  { to: '/fiscal-bancos', tab: 'PAPEL_DIA_17', title: 'Cédula Impuestos Día 17', description: 'ISR provisional, IVA definitivo y guía SAT (Solo lectura)', icon: Calculator }
];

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
          search={{ tab: 'RESULTADOS' } as unknown as Record<string, string>}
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

      <SectionCard bodyClassName="mt-0!" className="text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x divide-slate-200">
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'CXC_CXP' } as unknown as Record<string, string>}
            title="Abrir Cartera de Cuentas por Cobrar (PPD)"
            className="min-w-0 space-y-1 p-1.5 sm:pr-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-[10px] uppercase font-bold text-slate-600 block">Cuentas por Cobrar (Clientes)</span>
            <div className="font-mono font-bold text-sm tabular-nums text-slate-900">{formatCurrency(kpis.cuentasPorCobrar)}</div>
            <span className="text-[10px] text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cartera CxC</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'CXC_CXP' } as unknown as Record<string, string>}
            title="Abrir Cartera de Cuentas por Pagar (PPD)"
            className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:px-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-[10px] uppercase font-bold text-slate-600 block">Cuentas por Pagar (Proveedores)</span>
            <div className="font-mono font-bold text-sm tabular-nums text-slate-900">{formatCurrency(kpis.cuentasPorPagar)}</div>
            <span className="text-[10px] text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cartera CxP</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'PAPEL_DIA_17' } as unknown as Record<string, string>}
            title="Abrir Cédula de Impuestos Día 17 (Solo Lectura)"
            className="min-w-0 space-y-1 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0 p-1.5 sm:pl-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className="text-[10px] uppercase font-bold text-slate-600 block">IVA Neto del Mes (SAT)</span>
            <div className={`flex flex-wrap items-baseline gap-1 font-bold text-sm ${kpis.ivaPorPagarNeto > 0 ? 'text-amber-800' : kpis.ivaPorPagarNeto < 0 ? 'text-emerald-800' : 'text-slate-700'}`}>
              <span className="font-mono tabular-nums">{formatCurrency(Math.abs(kpis.ivaPorPagarNeto))}</span>
              <span className="text-xs font-semibold">
                {kpis.ivaPorPagarNeto > 0 ? '(A Cargo)' : kpis.ivaPorPagarNeto < 0 ? '(A Favor)' : '(En ceros)'}
              </span>
            </div>
            <span className="text-[10px] text-blue-700 font-medium inline-flex items-center gap-0.5">
              <span>Ver Cédula Día 17</span>
              <ArrowRight className="w-2.5 h-2.5" aria-hidden="true" />
            </span>
          </Link>
        </div>
      </SectionCard>

      <SectionCard
        icon={<FileCheck2 className="w-4 h-4" aria-hidden="true" />}
        iconTone="blue"
        title="Portal Ejecutivo de Consulta — Estados Financieros y Dossier"
        subtitle={`Acceso directo de solo lectura a la información financiera de ${mesActualNombre}`}
        actions={
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenDeliverables}
            leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Abrir Dossier (PDF / Excel)
          </Button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {PORTAL_SHORTCUTS.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={`${item.to}-${item.tab}`}
                to={item.to}
                search={{ tab: item.tab } as unknown as Record<string, string>}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40 transition flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Icon className="w-4 h-4 text-blue-700" aria-hidden="true" />
                    {item.title}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">{item.description}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}
