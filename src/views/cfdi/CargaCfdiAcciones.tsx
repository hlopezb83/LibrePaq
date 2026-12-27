import { ChevronDown, ChevronUp, CloudDownload, Loader2, Lock, Sparkles, UploadCloud } from 'lucide-react';
import { Button, InlineConfirm, Kbd } from '../../components/ui';
import { CfdiDropzoneSecondaryActions } from './CfdiDropzoneSecondaryActions';
import { CFDI_BATCH_GROUPING_LABELS as GROUPING_LABELS } from '../../lib/services/cfdi-display.helpers';
import type { useCargaCfdi } from './CfdiDropzoneBar';
import { c157, c192 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useCargaCfdi>;

type Props = {
  estado: Estado;
};

export function CargaCfdiAcciones({
  estado
}: Props) {
  const {
    isUploadingFiles, fileInputRef, handleFileUpload, pendingCfdisCount, isPeriodLocked,
    isReadOnlyClient, isBatchContabilizarPending, batchProgress, batchGroupingMode,
    onBatchContabilizarPending, showSoapFielPanel, setShowSoapFielPanel, onExportCsv,
    onExportZip, isExportingZip, hasVisibleCfdis, onOpenSimulator, onOpenSatMetadata,
    confirmBatchPoliza, setConfirmBatchPoliza, isSoapDownloadPending, isWriteBlocked
  } = estado;
  return (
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
            variant="export"
            size="md"
            loading={isBatchContabilizarPending}
            disabled={isBatchContabilizarPending || isWriteBlocked}
            onClick={() => setConfirmBatchPoliza(true)}
            title={isPeriodLocked ? 'Periodo bloqueado ante el SAT' : 'Contabilizar comprobantes pendientes en lote'}
            leftIcon={isWriteBlocked ? <Lock className="w-3.5 h-3.5" aria-hidden="true" /> : isBatchContabilizarPending ? <Loader2 className={c157} aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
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
              <Kbd tone="primary" className={c192}>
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
  );
}
