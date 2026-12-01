import {
  FileCheck2,
  FileSpreadsheet,
  Download,
  Lock,
  Printer
} from 'lucide-react';
import { Button, PageHeader, StatusBadge, TabBar, type TabBarItem } from '../../components/ui';
import { formatBalanceCutoffLabel } from '../../shared/date-utils';
import type { Company } from '../../shared/types';

export type ReportTabId =
  | 'BALANZA'
  | 'RESULTADOS'
  | 'BALANCE'
  | 'AUXILIARES'
  | 'FLUJOS_CAPITAL'
  | 'ANUAL'
  | 'ANEXO24'
  | 'ENTREGABLES';

export const PARTNER_ALLOWED_REPORT_TABS = new Set<ReportTabId>([
  'ENTREGABLES',
  'RESULTADOS',
  'BALANCE',
  'FLUJOS_CAPITAL'
]);

interface ReportesHeaderBarProps {
  company: Company;
  mesNombre: string;
  ejercicio: number;
  periodo?: number;
  activeTab: ReportTabId;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  isResultados12Col?: boolean;
  onTabChange: (tab: ReportTabId) => void;
  onOpenDeliverables: () => void;
  onExportCsv: () => void;
}

const TABS: ReadonlyArray<TabBarItem<ReportTabId>> = [
  { id: 'BALANZA', label: 'Balanza de Comprobación' },
  { id: 'RESULTADOS', label: 'Estado de Resultados (%)' },
  { id: 'BALANCE', label: 'Balance General (%)' },
  { id: 'AUXILIARES', label: 'Auxiliares y Diario General' },
  { id: 'FLUJOS_CAPITAL', label: 'Flujos y Capital (NIF)' },
  { id: 'ANUAL', label: 'Declaración Anual' },
  { id: 'ANEXO24', label: 'XML SAT Anexo 24' },
  { id: 'ENTREGABLES', label: 'Dossier de Cierre' }
];

export function ReportesHeaderBar({
  company,
  mesNombre,
  ejercicio,
  periodo,
  activeTab,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  isResultados12Col = false,
  onTabChange,
  onOpenDeliverables,
  onExportCsv
}: ReportesHeaderBarProps) {
  const visibleTabs = isReadOnlyClient
    ? TABS.filter((t) => PARTNER_ALLOWED_REPORT_TABS.has(t.id))
    : TABS;
  const isBalanzaFallbackCsv =
    activeTab === 'FLUJOS_CAPITAL' ||
    activeTab === 'ANEXO24' ||
    activeTab === 'ENTREGABLES' ||
    activeTab === 'AUXILIARES';
  const hideCsvButton = isReadOnlyClient && (activeTab === 'BALANZA' || isBalanzaFallbackCsv);
  const csvButtonLabel = isBalanzaFallbackCsv
    ? 'Balanza (.CSV)'
    : activeTab === 'ANUAL'
      ? 'Anual (.CSV)'
      : 'Excel (.CSV)';
  const csvButtonTitle = isBalanzaFallbackCsv
    ? 'Exportar Balanza de Comprobación en formato CSV para Excel'
    : activeTab === 'ANUAL'
      ? 'Exportar resumen de Declaración Anual en formato CSV para Excel'
      : 'Exportar reporte activo en formato CSV para Excel';
  const isPrintDisabled = activeTab === 'ANEXO24' || activeTab === 'AUXILIARES';
  const usesDeliverablePrint = activeTab === 'BALANZA' || activeTab === 'ENTREGABLES';
  const isWide12ColPrint = activeTab === 'RESULTADOS' && isResultados12Col;

  return (
    <PageHeader
      icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Estados Financieros y Balanza de Comprobación SAT"
      titleBadge={
        isPeriodLocked ? (
          <StatusBadge tone="amber" icon={<Lock className="w-3 h-3" aria-hidden="true" />}>
            Periodo Cerrado
          </StatusBadge>
        ) : undefined
      }
      subtitle={`Periodo: ${periodo === 13 ? formatBalanceCutoffLabel(ejercicio, periodo, mesNombre) : `${mesNombre} ${ejercicio}`} • Análisis Vertical (%) y Formatos Oficiales SAT (${company.rfc})`}
      actions={
        <div className="flex flex-wrap items-center gap-2 no-print">
          {!hideCsvButton && (
            <Button
              variant="export-outline"
              size="md"
              onClick={onExportCsv}
              title={csvButtonTitle}
              leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {csvButtonLabel}
            </Button>
          )}

          {!isPrintDisabled && (
            <Button
              variant="secondary"
              size="md"
              onClick={() => (usesDeliverablePrint ? onOpenDeliverables() : window.print())}
              title={
                usesDeliverablePrint
                  ? 'Abrir vista previa imprimible completa sin recorte de tabla'
                  : isWide12ColPrint
                    ? 'La vista 12 columnas es ancha y puede imprimirse recortada; se recomienda exportar Excel (.CSV) o Dossier'
                    : 'Imprimir o guardar como PDF'
              }
              leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Imprimir / PDF
            </Button>
          )}

          {isWide12ColPrint && (
            <span
              role="note"
              className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1"
            >
              Vista 12 Col: exporta Excel (.CSV) para evitar recorte al imprimir
            </span>
          )}

          <Button
            variant="primary"
            size="md"
            onClick={onOpenDeliverables}
            title="Generar paquete ejecutivo completo en PDF/Excel para el cliente o auditor"
            leftIcon={<FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Dossier PDF / Excel
          </Button>
        </div>
      }
      tabs={
        <TabBar
          tabs={visibleTabs}
          activeId={activeTab}
          onSelect={onTabChange}
          idPrefix="report-tab-"
          ariaLabel="Secciones de estados financieros y formatos SAT"
          panelId={`report-panel-${activeTab}`}
          className="no-print"
        />
      }
    />
  );
}
