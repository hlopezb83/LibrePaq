import { AlertCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { AlertBanner, Button, Checkbox, EmptyState, SectionCard } from '../../../components/ui';
import { DeliverableConfigTab } from './DeliverableConfigTab';
import { DEFAULT_DELIVERABLE_CONFIG, useExecutiveDeliverables } from './useExecutiveDeliverables';
import { ReportSegmentFilterBar } from '../ReportSegmentFilterBar';
import { type ExecutiveDeliverablePackageModalProps } from './ExecutiveDeliverablePackageModal';

type Props = Pick<ExecutiveDeliverablePackageModalProps, 'company' | 'year' | 'period'> & {
  d: ReturnType<typeof useExecutiveDeliverables>;
};

export function ControlesEntregables({ d }: Props) {
  const defaultFields: string[] = [];
  if (d.firmName === DEFAULT_DELIVERABLE_CONFIG.firmName) defaultFields.push('Firma Contable');
  if (d.auditorName.includes('María Elena Gómez Garza')) defaultFields.push('Contador/Auditor');
  if (d.auditorCedula.includes('4829103')) defaultFields.push('Cédula Profesional');
  if (d.legalRepName.includes('Alejandro Garza Martínez')) defaultFields.push('Representante Legal');

  const quickToggles = [
    { id: 'quick-cover', label: 'Portada / Razones Financieras', checked: d.includeCoverRatios, set: d.setIncludeCoverRatios },
    { id: 'quick-balanza', label: 'Balanza', checked: d.includeBalanza, set: d.setIncludeBalanza },
    { id: 'quick-resultados', label: 'Resultados', checked: d.includeResultados, set: d.setIncludeResultados },
    { id: 'quick-balance', label: 'Balance', checked: d.includeBalance, set: d.setIncludeBalance },
    { id: 'quick-nif', label: 'NIF B-2/B-4 y Antigüedad', checked: d.includeNifAging, set: d.setIncludeNifAging },
    { id: 'quick-dia17', label: 'Día 17', checked: d.includeDia17, set: d.setIncludeDia17 }
  ];

  return (
    <>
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

      {d.activeTab === 'DOSSIER' && d.reportsData && !d.isLoadingData && (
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
    </>
  );
}
