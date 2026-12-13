import { useEffect } from 'react';
import { AlertCircle, AlertTriangle, FileArchive, FileCheck2, FileSpreadsheet, RefreshCw } from 'lucide-react';
import type { Company } from '../../../shared/types';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { AlertBanner, Button, Checkbox, EmptyState, ModalShell, SectionCard, StatusBadge } from '../../../components/ui';
import { DeliverableConfigTab } from './DeliverableConfigTab';
import { DeliverableCoverAndRatiosDoc } from './DeliverableCoverAndRatiosDoc';
import { DeliverableBalanzaDoc } from './DeliverableBalanzaDoc';
import { DeliverableResultadosDoc } from './DeliverableResultadosDoc';
import { DeliverableBalanceDoc } from './DeliverableBalanceDoc';
import { DeliverableNifSummaryDoc } from './DeliverableNifSummaryDoc';
import { DeliverableBancosCxcDoc } from './DeliverableBancosCxcDoc';
import { DeliverableDia17Doc } from './DeliverableDia17Doc';
import { DeliverableHeaderActions, DeliverableModalHeader } from './DeliverableModalHeader';
import { DEFAULT_DELIVERABLE_CONFIG, useExecutiveDeliverables } from './useExecutiveDeliverables';
import { ReportSegmentFilterBar } from '../ReportSegmentFilterBar';

export interface ExecutiveDeliverablePackageModalProps {
  company: Company;
  year: number;
  period: number;
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'DOSSIER' | 'BALANZA' | 'RESULTADOS' | 'BALANCE' | 'DIA17' | 'CONFIG';
}

export function ExecutiveDeliverablePackageModal({
  company, year, period, isOpen, onClose, initialTab = 'DOSSIER'
}: ExecutiveDeliverablePackageModalProps) {
  const d = useExecutiveDeliverables({ company, year, period, isOpen, onClose, initialTab });

  useEffect(() => {
    if (d.dialogRef.current) d.dialogRef.current.id = 'executive-deliverable-modal';
  }, [isOpen, d.dialogRef]);

  const defaultFields: string[] = [];
  if (d.firmName === DEFAULT_DELIVERABLE_CONFIG.firmName) defaultFields.push('Firma Contable');
  if (d.auditorName.includes('María Elena Gómez Garza')) defaultFields.push('Contador/Auditor');
  if (d.auditorCedula.includes('4829103')) defaultFields.push('Cédula Profesional');
  if (d.legalRepName.includes('Alejandro Garza Martínez')) defaultFields.push('Representante Legal');

  const sigProps = {
    firmName: d.firmName, preparerName: d.preparerName, logoDataUrl: d.logoDataUrl,
    issuanceCity: d.issuanceCity, issuanceDate: d.issuanceDate, auditorName: d.auditorName,
    auditorCedula: d.auditorCedula, legalRepName: d.legalRepName, legalRepTitle: d.legalRepTitle,
    selectedSegmentLabel: d.selectedSegmentLabel
  };

  const quickToggles = [
    { id: 'quick-cover', label: 'Portada / Razones Financieras', checked: d.includeCoverRatios, set: d.setIncludeCoverRatios },
    { id: 'quick-balanza', label: 'Balanza', checked: d.includeBalanza, set: d.setIncludeBalanza },
    { id: 'quick-resultados', label: 'Resultados', checked: d.includeResultados, set: d.setIncludeResultados },
    { id: 'quick-balance', label: 'Balance', checked: d.includeBalance, set: d.setIncludeBalance },
    { id: 'quick-nif', label: 'NIF B-2/B-4 y Antigüedad', checked: d.includeNifAging, set: d.setIncludeNifAging },
    { id: 'quick-dia17', label: 'Día 17', checked: d.includeDia17, set: d.setIncludeDia17 }
  ];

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
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>Centro de Entregables Contables y Fiscales</span>
          <StatusBadge tone="blue" shape="tag">
            Dossier ({d.selectedDocsCount}/6)
          </StatusBadge>
        </span>
      }
      subtitle={
        <>
          {company.name} • RFC: <span className="font-mono font-semibold text-slate-800">{company.rfc}</span> •{' '}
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
        {d.activeTab !== 'CONFIG' && d.segments.length > 0 && (
          <div className="max-w-5xl mx-auto mb-3 no-print">
            <ReportSegmentFilterBar
              id="deliverable-segment-filter"
              segments={d.segments}
              selectedSegmentId={d.selectedSegmentId}
              onSelectSegment={d.setSelectedSegmentId}
              isLoading={Boolean(d.selectedSegmentId) && d.isLoadingData}
              isError={Boolean(d.selectedSegmentId) && d.isErrorData}
              errorMessage={d.isErrorData ? toFriendlyErrorMessage(d.dataError, 'No se pudo cargar el segmento.') : null}
            />
          </div>
        )}

        {d.isUsingDefaultSignatures && d.activeTab !== 'CONFIG' && (
          <div className="max-w-5xl mx-auto mb-4 no-print">
            <AlertBanner
              tone="warning"
              icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
              action={
                !d.isReadOnly ? (
                  <Button variant="secondary" size="sm" onClick={() => d.setActiveTab('CONFIG')}>
                    Personalizar firmas
                  </Button>
                ) : undefined
              }
            >
              Los entregables aún usan valores de ejemplo en:{' '}
              <strong>{defaultFields.length > 0 ? defaultFields.join(', ') : d.auditorName}</strong>.
              {!d.isReadOnly && ' Personalízalos antes de imprimir o enviar al cliente.'}
            </AlertBanner>
          </div>
        )}

        {((d.activeTab !== 'CONFIG' && d.activeTab !== 'DIA17' && d.isErrorData) || (d.activeTab === 'DIA17' && d.isErrorFiscal)) && (
          <div role="alert" className="max-w-lg mx-auto my-8">
            <EmptyState
              variant="card"
              tone="red"
              icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
              title={d.activeTab === 'DIA17' ? 'No se pudo calcular la Cédula Día 17' : 'No se pudieron calcular los entregables del periodo'}
              description={toFriendlyErrorMessage(d.activeTab === 'DIA17' ? d.fiscalError : d.dataError, 'Error de conexión al servidor contable.')}
              actions={
                <Button variant="primary" leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />} onClick={d.activeTab === 'DIA17' ? () => void d.refetchFiscal() : d.refetchData}>
                  Reintentar
                </Button>
              }
            />
          </div>
        )}

        {((d.activeTab !== 'CONFIG' && d.activeTab !== 'DIA17' && !d.isErrorData && d.isLoadingData) || (d.activeTab === 'DIA17' && !d.isErrorFiscal && d.isLoadingFiscal && !d.fiscalData)) && (
          <SectionCard as="div" className="max-w-lg mx-auto my-8 border-slate-200! p-8! text-center">
            <div role="status" aria-live="polite" aria-busy="true" className="text-xs text-slate-600">
              Calculando estados financieros y cédula Día 17 para impresión...
            </div>
          </SectionCard>
        )}

        {d.activeTab !== 'CONFIG' && !d.isErrorData && !d.isLoadingData && d.isLoadingSecondary && (
          <div role="status" aria-live="polite" className="max-w-5xl mx-auto mb-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-2 text-xs font-medium text-blue-900 no-print">
            Cargando cédulas complementarias (comparativo interanual, bancos, antigüedad y Día 17) antes de habilitar descarga...
          </div>
        )}

        {d.activeTab === 'DOSSIER' && !d.isErrorData && !d.isLoadingData && (
          <div className="max-w-5xl mx-auto mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs shadow-2xs no-print">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-slate-800">
                Secciones (<span className="font-mono tabular-nums">{d.selectedDocsCount}/6</span>):
              </span>
              {quickToggles.map((doc) => (
                <Checkbox
                  key={doc.id}
                  id={doc.id}
                  checked={doc.checked}
                  onChange={doc.set}
                  containerClassName="items-center!"
                  label={<span className="font-normal select-none text-slate-700">{doc.label}</span>}
                />
              ))}
            </div>
            <Checkbox
              id="quick-hide-zero"
              checked={d.hideZeroAccounts}
              onChange={d.setHideZeroAccounts}
              containerClassName="items-center!"
              label={<span className="font-medium select-none text-slate-700">Ocultar $0.00</span>}
            />
          </div>
        )}

        {d.activeTab === 'DOSSIER' && !d.isErrorData && !d.isLoadingData && d.selectedDocsCount === 0 && (
          <div className="max-w-lg mx-auto my-8">
            <EmptyState
              variant="card"
              tone="blue"
              title="Sin documentos seleccionados"
              description="No hay documentos seleccionados para el dossier de cierre."
              actions={
                <Button variant="primary" onClick={() => d.setActiveTab('CONFIG')}>
                  Ir a Firmas y Membrete
                </Button>
              }
            />
          </div>
        )}

        {d.activeTab === 'CONFIG' && (
          <DeliverableConfigTab
            firmName={d.firmName} setFirmName={d.setFirmName}
            preparerName={d.preparerName} setPreparerName={d.setPreparerName}
            issuanceCity={d.issuanceCity} setIssuanceCity={d.setIssuanceCity}
            issuanceDate={d.issuanceDate} setIssuanceDate={d.setIssuanceDate}
            auditorName={d.auditorName} setAuditorName={d.setAuditorName}
            auditorCedula={d.auditorCedula} setAuditorCedula={d.setAuditorCedula}
            legalRepName={d.legalRepName} setLegalRepName={d.setLegalRepName}
            legalRepTitle={d.legalRepTitle} setLegalRepTitle={d.setLegalRepTitle}
            logoDataUrl={d.logoDataUrl} setLogoDataUrl={d.setLogoDataUrl}
            accountantNotes={d.accountantNotes} setAccountantNotes={d.setAccountantNotes}
            includeCoverRatios={d.includeCoverRatios} setIncludeCoverRatios={d.setIncludeCoverRatios}
            includeBalanza={d.includeBalanza} setIncludeBalanza={d.setIncludeBalanza}
            includeResultados={d.includeResultados} setIncludeResultados={d.setIncludeResultados}
            includeBalance={d.includeBalance} setIncludeBalance={d.setIncludeBalance}
            includeNifAging={d.includeNifAging} setIncludeNifAging={d.setIncludeNifAging}
            includeDia17={d.includeDia17} setIncludeDia17={d.setIncludeDia17}
            hideZeroAccounts={d.hideZeroAccounts} setHideZeroAccounts={d.setHideZeroAccounts}
            isReadOnly={d.isReadOnly} isSavingBranding={d.isSavingBranding} onSaveBranding={d.handleSaveBranding}
            canSaveAtOrgLevel={d.canSaveAtOrgLevel} isSavingOrgBranding={d.isSavingOrgBranding} onSaveOrgBranding={d.handleSaveOrgBranding}
            onPreviewDossier={() => {
              d.flushPendingSave?.();
              d.setActiveTab('DOSSIER');
            }}
          />
        )}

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
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            accountantNotes={d.accountantNotes}
            reportsData={d.reportsData} fiscalData={d.fiscalData}
            {...sigProps}
          />
        )}

        {((d.activeTab === 'DOSSIER' && d.includeBalanza) || d.activeTab === 'BALANZA') && d.reportsData && (
          <DeliverableBalanzaDoc
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            hideZeroAccounts={d.hideZeroAccounts}
            trialBalance={d.reportsData.trialBalance} totals={d.reportsData.totals}
            {...sigProps}
          />
        )}

        {((d.activeTab === 'DOSSIER' && d.includeResultados) || d.activeTab === 'RESULTADOS') && d.reportsData && (
          <DeliverableResultadosDoc
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            hideZeroAccounts={d.hideZeroAccounts}
            incomeStatement={d.reportsData.incomeStatement}
            prevMonthIncomeStatement={d.prevMonthReportsData?.incomeStatement}
            {...sigProps}
          />
        )}

        {((d.activeTab === 'DOSSIER' && d.includeBalance) || d.activeTab === 'BALANCE') && d.reportsData && (
          <DeliverableBalanceDoc
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            hideZeroAccounts={d.hideZeroAccounts}
            balanceSheet={d.reportsData.balanceSheet}
            {...sigProps}
          />
        )}

        {d.activeTab === 'DOSSIER' && d.includeNifAging && d.extendedStatements && (
          <DeliverableNifSummaryDoc
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            extendedStatements={d.extendedStatements} agingData={d.agingData}
            {...sigProps}
          />
        )}

        {d.activeTab === 'DOSSIER' && d.includeNifAging && (d.bankReconciliations.length > 0 || d.agingData) && (
          <DeliverableBancosCxcDoc
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            bankReconciliations={d.bankReconciliations} agingData={d.agingData}
            trialBalance={d.reportsData?.trialBalance}
            {...sigProps}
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
            company={company} year={year} period={period} mesNombre={d.mesNombre}
            fechaVencimientoDia17={d.fechaVencimientoDia17}
            fiscalData={d.fiscalData} isrSaldoNoAplicado={d.isrSaldoNoAplicado}
            {...sigProps}
          />
        )}
      </div>
    </ModalShell>
  );
}
