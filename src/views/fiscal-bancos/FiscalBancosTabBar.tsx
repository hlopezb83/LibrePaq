import {
  BadgeDollarSign,
  Boxes,
  Building2,
  Calculator,
  FileSpreadsheet,
  Landmark,
  Users,
  Wallet
} from 'lucide-react';
import { PageHeader, TabBar, type TabBarItem } from '../../components/ui';

export type FiscalBancosTabId =
  | 'CONCILIACION'
  | 'DIOT'
  | 'PADRON_RFC'
  | 'ACTIVOS_FIJOS'
  | 'PAPEL_DIA_17'
  | 'CXC_CXP'
  | 'NOMINA_IMSS'
  | 'INVENTARIO_COSTO';

export const PARTNER_ALLOWED_FISCAL_TABS = new Set<FiscalBancosTabId>(['CXC_CXP', 'PAPEL_DIA_17']);

export interface FiscalBancosTabBarProps {
  activeTab: FiscalBancosTabId;
  setActiveTab: (tab: FiscalBancosTabId) => void;
  isReadOnlyClient?: boolean;
}

const TABS: ReadonlyArray<TabBarItem<FiscalBancosTabId>> = [
  { id: 'CONCILIACION', label: 'Conciliación Bancos', icon: <Landmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'DIOT', label: 'DIOT (.txt)', icon: <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'PADRON_RFC', label: 'Padrón 69-B', icon: <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'ACTIVOS_FIJOS', label: 'Activos Fijos (INPC)', icon: <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'PAPEL_DIA_17', label: 'Cédula Día 17', icon: <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'CXC_CXP', label: 'CxC / CxP (PPD)', icon: <Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'NOMINA_IMSS', label: 'Nómina / IMSS / ISN', icon: <BadgeDollarSign className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
  { id: 'INVENTARIO_COSTO', label: 'Inventario / Costo', icon: <Boxes className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> }
];

export function FiscalBancosTabBar({
  activeTab,
  setActiveTab,
  isReadOnlyClient = false
}: FiscalBancosTabBarProps) {
  const visibleTabs = isReadOnlyClient
    ? TABS.filter((tab) => PARTNER_ALLOWED_FISCAL_TABS.has(tab.id))
    : TABS;

  return (
    <PageHeader
      icon={<Landmark className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title={
        isReadOnlyClient
          ? 'Cartera de Clientes/Proveedores e Impuestos (Solo Lectura)'
          : 'Tesorería, Bancos y Cierre Fiscal'
      }
      subtitle={
        isReadOnlyClient
          ? 'Consulta ejecutiva de antigüedad de saldos CxC/CxP y determinación mensual Día 17'
          : 'Conciliación bancaria, declaraciones SAT, control patrimonial, nómina y cierre mensual'
      }
      tabs={
        <TabBar
          tabs={visibleTabs}
          activeId={activeTab}
          onSelect={setActiveTab}
          idPrefix="fb-tab-"
          ariaLabel={
            isReadOnlyClient
              ? 'Pestañas de Cartera e Impuestos'
              : 'Pestañas de Tesorería y Cierre Fiscal'
          }
          panelId={`fb-panel-${activeTab}`}
          className="no-print"
        />
      }
    />
  );
}
