import { FileCode2, Loader2, UploadCloud } from 'lucide-react';
import { AlertBanner, PageHeader, StatusBadge, TabBar } from '../../components/ui';
import { SatSoapFielPanel } from './sat-soap/SatSoapFielPanel';
import { getFirstDateForPeriod, getLastDateForPeriod } from '../../lib/formatters';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-seeder';
import type { useCargaCfdi } from './CfdiDropzoneBar';
import { CargaCfdiAcciones } from './CargaCfdiAcciones';

export function CargaCfdiContenido(estado: ReturnType<typeof useCargaCfdi>) {
  const {
    isDragging, setIsDragging, uploadBatchProgress, handleDrop, pendingCfdisCount,
    isPeriodLocked, isReadOnlyClient, isBatchContabilizarPending, batchProgress,
    batchGroupingMode, onBatchContabilizarPending, showSoapFielPanel, activeCompany,
    activeCompanyId, currentYear, currentPeriod, onSoapDownloadSuccess, tab, setTab,
    setIsSoapDownloadPending, isWriteBlocked, uploadPct, batchPct, tabs
  } = estado;

  return (
    <>
      <div
        onDragOver={(e) => {
          if (isWriteBlocked) return;
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragging(false);
          }
        }}
        onDrop={(e) => {
          if (isWriteBlocked) {
            e.preventDefault();
            setIsDragging(false);
            return;
          }
          handleDrop(e);
        }}
      >
        <PageHeader
          icon={<FileCode2 className="w-5 h-5" aria-hidden="true" />}
          iconTone="blue"
          title="Bóveda Digital de Comprobantes (ADD CFDI 4.0)"
          subtitle={
            isDragging
              ? '¡Suelta tus archivos .XML o .ZIP aquí para importarlos a la Bóveda ADD!'
              : 'Descarga facturas del mes desde el SAT con e.firma, sube archivos .XML o .ZIP del SAT, o arrástralos aquí'
          }
          className={isDragging ? 'border-2 border-dashed border-blue-600 bg-blue-50/40' : ''}
          actions={
            <CargaCfdiAcciones estado={estado} />
          }
          tabs={
            <TabBar
              mode="group"
              idPrefix="cfdi-tab-"
              ariaLabel="Filtrar por dirección y estatus contable"
              tabs={tabs}
              activeId={tab}
              onSelect={setTab}
            />
          }
        />
      </div>

      {/* Banner de progreso y advertencia de permanencia */}
      {uploadBatchProgress && (
        <AlertBanner
          tone="blue"
          liveMode="status"
          icon={<UploadCloud className="w-4 h-4 animate-pulse" aria-hidden="true" />}
          title={`Importando XMLs en lotes secuenciales de 200 (${uploadBatchProgress.currentBatch}/${uploadBatchProgress.totalBatches})...`}
          action={
            <StatusBadge tone="blue" shape="tag">
              {uploadBatchProgress.processed} / {uploadBatchProgress.total} archivos XML ({uploadPct}%)
            </StatusBadge>
          }
        >
          <span>Mantén esta pestaña abierta.</span>
          <div
            role="progressbar"
            aria-label="Progreso de importación de archivos XML"
            aria-valuenow={uploadPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full bg-blue-200/80 rounded-full h-2 overflow-hidden mt-2"
          >
            <div
              className="bg-blue-700 h-2 rounded-full w-full origin-left transition-transform duration-200 ease-[var(--ease-out)]"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0.04, uploadPct / 100))})` }}
            />
          </div>
        </AlertBanner>
      )}

      {batchProgress && (
        <AlertBanner
          tone="success"
          liveMode="status"
          icon={<Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          title="Contabilizando comprobantes en lote..."
          action={<StatusBadge tone="emerald" shape="tag">{batchProgress.current} de {Math.max(1, batchProgress.total)} pólizas ({batchPct}%)</StatusBadge>}
        >
          <span>Por favor mantén esta pestaña abierta.</span>
          <div role="progressbar" aria-label="Progreso de contabilización en lote" aria-valuenow={batchPct} aria-valuemin={0} aria-valuemax={100} className="w-full bg-emerald-200/80 rounded-full h-2.5 overflow-hidden mt-2">
            <div className="bg-emerald-700 h-2.5 rounded-full w-full origin-left transition-transform duration-200 ease-[var(--ease-out)]" style={{ transform: `scaleX(${Math.min(1, Math.max(0.03, batchPct / 100))})` }} />
          </div>
        </AlertBanner>
      )}

      {/* Panel de Descarga Masiva del SAT con e.firma */}
      {showSoapFielPanel && activeCompany && (
        <div id="sat-soap-fiel-section" className="space-y-2">
          <SatSoapFielPanel
            companyId={activeCompanyId} companyRfc={activeCompany.rfc}
            defaultStartDate={getFirstDateForPeriod(currentYear, currentPeriod)}
            defaultEndDate={getLastDateForPeriod(currentYear, currentPeriod)}
            onDownloadSuccess={onSoapDownloadSuccess} isDemoCompany={isSandboxDemoCompany(activeCompany)}
            currentYear={currentYear} currentPeriod={currentPeriod}
            pendingCfdisCount={pendingCfdisCount} batchGroupingMode={batchGroupingMode}
            onBatchAutoPoliza={onBatchContabilizarPending} isBatchAutoPolizaPending={isBatchContabilizarPending}
            isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnlyClient}
            onSoapPendingChange={setIsSoapDownloadPending}
          />
        </div>
      )}
    </>
  );
}
