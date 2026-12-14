import { Link } from '@tanstack/react-router';
import { ArrowRight, Calculator, FileCheck2, FileSpreadsheet, Printer, Scale, TrendingUp, Wallet } from 'lucide-react';
import { Button, SectionCard } from '../../components/ui';
import type { DashboardClientPortalSectionProps } from './DashboardClientPortalSection';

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

export function AccesosCliente({ mesActualNombre, onOpenDeliverables }: Pick<DashboardClientPortalSectionProps, 'mesActualNombre' | 'onOpenDeliverables'>) {
  return (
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
              search={{ tab: item.tab }}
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
  );
}
