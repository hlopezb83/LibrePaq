import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CloudDownload,
  FileCode2,
  Loader2, Lock,
  Sparkles,
  UploadCloud
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  InlineConfirm,
  Kbd,
  PageHeader,
  StatusBadge,
  TabBar,
  type TabBarItem
} from '../../components/ui';
import { CfdiDropzoneSecondaryActions } from './CfdiDropzoneSecondaryActions';
import { CFDI_BATCH_GROUPING_LABELS as GROUPING_LABELS } from '../../lib/services/cfdi-display.helpers';
import type { CfdiTabFilter } from '../../lib/services/cfdi-filter';
import { SatSoapFielPanel } from './sat-soap/SatSoapFielPanel';
import { getFirstDateForPeriod, getLastDateForPeriod } from '../../lib/formatters';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-seeder';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { Company } from '../../shared/types';

export interface CfdiDropzoneBarProps {
  isDragging: boolean;
  setIsDragging: (val: boolean) => void;
  isUploadingFiles?: boolean;
  uploadBatchProgress?: {
    currentBatch: number;
    totalBatches: number;
    processed: number;
    total: number;
  } | null;
  handleDrop: (e: React.DragEvent<HTMLDivElement>) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  pendingCfdisCount: number;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  isBatchContabilizarPending: boolean;
  batchProgress?: { current: number; total: number } | null;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onBatchContabilizarPending: () => void;
  showSoapFielPanel: boolean;
  setShowSoapFielPanel: React.Dispatch<React.SetStateAction<boolean>>;
  onExportCsv: () => void;
  onExportZip?: () => void;
  isExportingZip?: boolean;
  hasVisibleCfdis?: boolean;
  onOpenSimulator: () => void;
  onOpenSatMetadata?: () => void;
  activeCompany?: Company | null;
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  onSoapDownloadSuccess: (msg: string) => void;
  tab: CfdiTabFilter;
  setTab: (tab: CfdiTabFilter) => void;
  totalCfdisCount: number;
  emitidosCount: number;
  recibidosCount: number;
}

export function CfdiDropzoneBar({
  isDragging,
  setIsDragging,
  isUploadingFiles = false,
  uploadBatchProgress = null,
  handleDrop,
  fileInputRef,
  handleFileUpload,
  pendingCfdisCount,
  isPeriodLocked,
  isReadOnlyClient = false,
  isBatchContabilizarPending,
  batchProgress,
  batchGroupingMode = 'PER_CFDI',
  onBatchContabilizarPending,
  showSoapFielPanel,
  setShowSoapFielPanel,
  onExportCsv,
  onExportZip,
  isExportingZip = false,
  hasVisibleCfdis = false,
  onOpenSimulator,
  onOpenSatMetadata,
  activeCompany,
  activeCompanyId,
  currentYear,
  currentPeriod,
  onSoapDownloadSuccess,
  tab,
  setTab,
  totalCfdisCount,
  emitidosCount,
  recibidosCount
}: CfdiDropzoneBarProps) {
  const [confirmBatchPoliza, setConfirmBatchPoliza] = useState(false);
  useEffect(() => {
    setConfirmBatchPoliza(false);
  }, [activeCompanyId, currentYear, currentPeriod]);
  const [isSoapDownloadPending, setIsSoapDownloadPending] = useState(false);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const uploadPct = uploadBatchProgress
    ? Math.round((uploadBatchProgress.processed / Math.max(1, uploadBatchProgress.total)) * 100)
    : 0;
  const batchPct = batchProgress
    ? Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)
    : 0;

  const tabs: ReadonlyArray<TabBarItem<CfdiTabFilter>> = [
    { id: 'ALL', label: 'Todos', count: totalCfdisCount },
    { id: 'PENDING', label: 'Por Contabilizar', count: pendingCfdisCount },
    { id: 'EMITIDO', label: 'Emitidos (Ingreso)', count: emitidosCount },
    { id: 'RECIBIDO', label: 'Recibidos (Gasto)', count: recibidosCount }
  ];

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
            <>
              {!isReadOnlyClient && pendingCfdisCount > 0 && (
                confirmBatchPoliza ? (
                  <InlineConfirm
                    tone="primary"
                    busy={isBatchContabilizarPending}
                    message={`¿Contabilizar ${pendingCfdisCount} CFDI(s) (${GROUPING_LABELS[batchGroupingMode]})?`}
                    confirmLabel={isBatchContabilizarPending ? 'Contabilizando...' : 'Confirmar'}
                    cancelLabel="Cancelar"
                    ariaLabel="Confirmar contabilización en lote de comprobantes pendientes"
                    onConfirm={() => {
                      setConfirmBatchPoliza(false);
                      onBatchContabilizarPending();
                    }}
                    onCancel={() => setConfirmBatchPoliza(false)}
                  />
                ) : (
                  <Button
                    variant="primary"
                    size="md"
                    loading={isBatchContabilizarPending}
                    disabled={isBatchContabilizarPending || isWriteBlocked}
                    onClick={() => setConfirmBatchPoliza(true)}
                    title={isPeriodLocked ? 'Periodo bloqueado ante el SAT' : 'Contabilizar comprobantes pendientes en lote'}
                    leftIcon={isWriteBlocked ? <Lock className="w-3.5 h-3.5" aria-hidden="true" /> : isBatchContabilizarPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {isBatchContabilizarPending
                      ? batchProgress
                        ? `Contabilizando (${batchProgress.current}/${Math.max(1, batchProgress.total)})...`
                        : 'Contabilizando...'
                      : isPeriodLocked
                      ? 'Periodo Bloqueado'
                      : `Contabilizar (${pendingCfdisCount})`}
                  </Button>
                )
              )}

              {!isReadOnlyClient && (
                <>
                  <Button
                    variant={showSoapFielPanel ? 'primary' : 'secondary'}
                    size="md"
                    disabled={isSoapDownloadPending || isWriteBlocked}
                    aria-expanded={showSoapFielPanel}
                    aria-controls="sat-soap-fiel-section"
                    onClick={() => {
                      if (isSoapDownloadPending || isWriteBlocked) return;
                      setShowSoapFielPanel((prev) => !prev);
                    }}
                    title={
                      isPeriodLocked
                        ? 'Periodo bloqueado ante el SAT'
                        : isSoapDownloadPending
                          ? 'Descarga SAT en curso — espera a que termine antes de cerrar el panel'
                          : 'Descargar automáticamente facturas emitidas y recibidas del SAT con e.firma'
                    }
                    leftIcon={<CloudDownload className="w-4 h-4" aria-hidden="true" />}
                    rightIcon={
                      showSoapFielPanel ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )
                    }
                  >
                    <span>Descargar del SAT (e.firma)</span>
                  </Button>

                  <input
                    id="cfdi-dropzone-upload"
                    ref={fileInputRef}
                    type="file" tabIndex={-1} aria-hidden="true"
                    disabled={isUploadingFiles || isWriteBlocked}
                    accept=".xml,text/xml,.zip,application/zip,application/x-zip-compressed"
                    multiple
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                  <Button
                    variant="primary"
                    size="md"
                    loading={isUploadingFiles}
                    disabled={isUploadingFiles || isWriteBlocked}
                    onClick={() => fileInputRef.current?.click()}
                    title={
                      isPeriodLocked
                        ? 'Periodo bloqueado ante el SAT'
                        : isUploadingFiles
                          ? 'Importando archivos XML…'
                          : 'Subir archivos XML o ZIP locales a la Bóveda ADD (Alt+U)'
                    }
                    leftIcon={
                      <UploadCloud
                        className={`w-3.5 h-3.5 ${isUploadingFiles ? 'animate-pulse' : ''}`}
                        aria-hidden="true"
                      />
                    }
                    rightIcon={
                      <Kbd tone="primary" className="hidden sm:inline-flex">
                        Alt+U
                      </Kbd>
                    }
                  >
                    {isUploadingFiles ? 'Importando XMLs...' : 'Subir XMLs / ZIP'}
                  </Button>
                </>
              )}

              <CfdiDropzoneSecondaryActions
                isReadOnlyClient={isReadOnlyClient} isExportingZip={isExportingZip}
                hasVisibleCfdis={hasVisibleCfdis} onOpenSimulator={onOpenSimulator}
                onOpenSatMetadata={onOpenSatMetadata} onExportCsv={onExportCsv} onExportZip={onExportZip}
              />
            </>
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
