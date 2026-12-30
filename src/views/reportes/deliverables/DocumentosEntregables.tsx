import { FileArchive, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { AlertBanner, Button } from '../../../components/ui';
import { DeliverableCoverAndRatiosDoc } from './DeliverableCoverAndRatiosDoc';
import { DeliverableBalanzaDoc } from './DeliverableBalanzaDoc';
import { DeliverableResultadosDoc } from './DeliverableResultadosDoc';
import { DeliverableBalanceDoc } from './DeliverableBalanceDoc';
import { DeliverableNifSummaryDoc } from './DeliverableNifSummaryDoc';
import { DeliverableBancosCxcDoc } from './DeliverableBancosCxcDoc';
import { DeliverableDia17Doc } from './DeliverableDia17Doc';
import { useExecutiveDeliverables } from './useExecutiveDeliverables';
import { type ExecutiveDeliverablePackageModalProps } from './ExecutiveDeliverablePackageModal';

type Props = Pick<ExecutiveDeliverablePackageModalProps, 'company' | 'year' | 'period'> & {
  d: ReturnType<typeof useExecutiveDeliverables>;
};

export function DocumentosEntregables({ company, year, period, d }: Props) {
  const info = {
    company, year, period, mesNombre: d.mesNombre,
    firmName: d.firmName, preparerName: d.preparerName, logoDataUrl: d.logoDataUrl,
    issuanceCity: d.issuanceCity, issuanceDate: d.issuanceDate, auditorName: d.auditorName,
    auditorCedula: d.auditorCedula, legalRepName: d.legalRepName, legalRepTitle: d.legalRepTitle,
    selectedSegmentLabel: d.selectedSegmentLabel
  };

  return (
    <>
      {d.activeTab === 'DOSSIER' && d.reportsData && (
        <div className="max-w-5xl mx-auto mb-3 flex flex-wrap items-center justify-end gap-2 no-print">
          <Button variant="export" size="sm" loading={d.isExporting} disabled={d.exportBlocked} onClick={d.handleExportAllXlsx} leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}>Descargar Libro Excel (.xlsx)</Button>
          <Button variant="export-outline" size="sm" onClick={d.handleClosingZip}
            disabled={Boolean(d.selectedSegmentId) || d.isErrorData || (d.includeDia17 && d.fiscalUnavailable)}
            title={d.selectedSegmentId ? 'Selecciona toda la empresa para incluir Anexo 24.' : 'Descargar carpeta de cierre consolidada'} leftIcon={<FileArchive className="w-3.5 h-3.5" aria-hidden="true" />}>Carpeta de Cierre (.zip)</Button>
        </div>
      )}
      {d.activeTab === 'DOSSIER' && d.includeCoverRatios && d.reportsData && (
        <DeliverableCoverAndRatiosDoc
          accountantNotes={d.accountantNotes}
          reportsData={d.reportsData} fiscalData={d.fiscalData}
          {...info}
        />
      )}

      {((d.activeTab === 'DOSSIER' && d.includeBalanza) || d.activeTab === 'BALANZA') && d.reportsData && (
        <DeliverableBalanzaDoc
          hideZeroAccounts={d.hideZeroAccounts}
          trialBalance={d.reportsData.trialBalance} totals={d.reportsData.totals}
          {...info}
        />
      )}

      {((d.activeTab === 'DOSSIER' && d.includeResultados) || d.activeTab === 'RESULTADOS') && d.reportsData && (
        <DeliverableResultadosDoc
          hideZeroAccounts={d.hideZeroAccounts}
          incomeStatement={d.reportsData.incomeStatement}
          prevMonthIncomeStatement={d.prevMonthReportsData?.incomeStatement}
          {...info}
        />
      )}

      {((d.activeTab === 'DOSSIER' && d.includeBalance) || d.activeTab === 'BALANCE') && d.reportsData && (
        <DeliverableBalanceDoc
          hideZeroAccounts={d.hideZeroAccounts}
          balanceSheet={d.reportsData.balanceSheet}
          {...info}
        />
      )}

      {d.activeTab === 'DOSSIER' && d.includeNifAging && d.extendedStatements && (
        <DeliverableNifSummaryDoc
          extendedStatements={d.extendedStatements} agingData={d.agingData}
          {...info}
        />
      )}

      {d.activeTab === 'DOSSIER' && d.includeNifAging && (d.bankReconciliations.length > 0 || d.agingData) && (
        <DeliverableBancosCxcDoc
          bankReconciliations={d.bankReconciliations} agingData={d.agingData}
          trialBalance={d.reportsData?.trialBalance}
          {...info}
        />
      )}

      {d.activeTab === 'DOSSIER' && (d.includeDia17 || d.includeCoverRatios) && d.isErrorFiscal && !d.isErrorData && (
        <div className="max-w-5xl mx-auto mt-4 no-print">
          <AlertBanner
            tone="warning"
            action={
              <Button variant="secondary" size="sm" onClick={() => void d.refetchFiscal()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
                Reintentar Día 17
              </Button>
            }
          >
            No se pudo cargar la Cédula Día 17 ({toFriendlyErrorMessage(d.fiscalError, 'error de cálculo fiscal')}). Balanza, Resultados y Balance siguen disponibles.
          </AlertBanner>
        </div>
      )}

      {((d.activeTab === 'DOSSIER' && d.includeDia17) || d.activeTab === 'DIA17') && d.fiscalData && (
        <DeliverableDia17Doc
          fechaVencimientoDia17={d.fechaVencimientoDia17}
          fiscalData={d.fiscalData} isrSaldoNoAplicado={d.isrSaldoNoAplicado}
          {...info}
        />
      )}
    </>
  );
}
