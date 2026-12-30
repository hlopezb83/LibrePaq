import type { DeliverableTabId } from '../../../context/UIModalContext';
import { useEffect } from 'react';
import { FileCheck2 } from 'lucide-react';
import type { Company } from '../../../shared/types';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { ModalShell, StatusBadge } from '../../../components/ui';
import { DeliverableHeaderActions, DeliverableModalHeader } from './DeliverableModalHeader';
import { useExecutiveDeliverables } from './useExecutiveDeliverables';
import { ControlesEntregables } from './ControlesEntregables';
import { DocumentosEntregables } from './DocumentosEntregables';
import { c208, c218 } from '../../../components/ui/cls';

export interface ExecutiveDeliverablePackageModalProps {
  company: Company;
  year: number;
  period: number;
  isOpen: boolean;
  onClose: () => void;
  initialTab?: DeliverableTabId;
}

export function ExecutiveDeliverablePackageModal({
  company, year, period, isOpen, onClose, initialTab = 'DOSSIER'
}: ExecutiveDeliverablePackageModalProps) {
  const d = useExecutiveDeliverables({ company, year, period, isOpen, onClose, initialTab });

  useEffect(() => {
    if (d.dialogRef.current) d.dialogRef.current.id = 'executive-deliverable-modal';
  }, [isOpen, d.dialogRef]);

  return (
    <ModalShell
      dialogRef={d.dialogRef}
      isOpen={isOpen}
      onClose={() => {
        d.flushPendingSave?.();
        onClose();
      }}
      usePortal
      busy={d.isExporting}
      maxWidth="6xl"
      titleId="executive-deliverables-title"
      closeLabel="Cerrar ventana de entregables"
      dialogClassName="printable-modal-dialog [&>header]:print:hidden"
      bodyClassName="bg-slate-100/60 scrollable-panel printable-dossier sm:p-6"
      icon={<FileCheck2 className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title={
        <span className={c208}>
          <span>Centro de Entregables Contables y Fiscales</span>
          <StatusBadge tone="blue" shape="tag">
            Dossier ({d.selectedDocsCount}/6)
          </StatusBadge>
        </span>
      }
      subtitle={
        <>
          {company.name} • RFC: <span className={c218}>{company.rfc}</span> •{' '}
          {period === 13 ? formatBalanceCutoffLabel(year, period, d.mesNombre) : `${d.mesNombre} ${year}`}
          {d.selectedSegmentLabel ? ` • Segmento: ${d.selectedSegmentLabel}` : ''}
        </>
      }
      headerExtra={
        <DeliverableHeaderActions
          copiedSummary={d.copiedSummary}
          isDataReady={!d.exportBlocked}
          selectedDocsCount={d.selectedDocsCount}
          onCopySummary={d.handleCopyExecutiveSummary}
          onExportXlsx={d.handleExportAllXlsx}
          isExporting={d.isExporting}
          onExportCsv={d.handleExportAllCsv}
          onPrint={d.handlePrint}
          activeTab={d.activeTab}
        />
      }
      headerTabs={
        <DeliverableModalHeader
          selectedDocsCount={d.selectedDocsCount}
          activeTab={d.activeTab}
          setActiveTab={(nextTab) => {
            if (d.activeTab === 'CONFIG' && nextTab !== 'CONFIG') {
              d.flushPendingSave?.();
            }
            d.setActiveTab(nextTab);
          }}
        />
      }
    >
      <div
        role="tabpanel"
        id={`deliv-panel-${d.activeTab}`}
        aria-labelledby={`deliv-tab-${d.activeTab}`}
      >
        <ControlesEntregables company={company} year={year} period={period} d={d}/>

        {!(d.activeTab === 'DIA17' ? d.isErrorFiscal : d.isErrorData) && (
          <DocumentosEntregables company={company} year={year} period={period} d={d}/>
        )}
      </div>
    </ModalShell>
  );
}
