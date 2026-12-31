import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { SectionCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { IndicadoresFinancieros, IvaDelMes, type ResumenFinanciero } from './IndicadoresFinancieros';
import { AccesosCliente } from './AccesosCliente';
import { c219, c54, c74 } from '../../components/ui/cls';

export interface DashboardClientPortalSectionProps extends ResumenFinanciero {
  onOpenDeliverables: () => void;
}

export function DashboardClientPortalSection(props: DashboardClientPortalSectionProps) {
  const { kpis, mesActualNombre, onOpenDeliverables } = props;
  return (
    <div className="space-y-4">
      <IndicadoresFinancieros datos={props} />

      <SectionCard bodyClassName="mt-0!" className="text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x divide-slate-200">
          <Link
            to="/fiscal-bancos"
            search={{ tab: 'CXC_CXP' }}
            title="Abrir Cartera de Cuentas por Cobrar (PPD)"
            className="min-w-0 space-y-1 p-1.5 sm:pr-3 block hover:bg-slate-50 rounded-lg transition"
          >
            <span className={c74}>Cuentas por Cobrar (Clientes)</span>
            <div className={c219}>{formatCurrency(kpis.cuentasPorCobrar)}</div>
            <span className={c54}>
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
            <span className={c74}>Cuentas por Pagar (Proveedores)</span>
            <div className={c219}>{formatCurrency(kpis.cuentasPorPagar)}</div>
            <span className={c54}>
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
            <span className={c74}>IVA Neto del Mes (SAT)</span>
            <IvaDelMes importe={kpis.ivaPorPagarNeto} />
            <span className={c54}>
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
