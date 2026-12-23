import { CfdiInvoicePreviewModal } from './cfdi/preview/CfdiInvoicePreviewModal';
import { CfdiBatchPreviewModal } from './cfdi/CfdiBatchPreviewModal';
import { CfdiContabilizarModal } from './cfdi/CfdiContabilizarModal';
import { CfdiSimulatorModal } from './cfdi/CfdiSimulatorModal';
import { CfdiXmlViewerModal } from './cfdi/CfdiXmlViewerModal';
import { SatMetadataReconcileModal } from './cfdi/SatMetadataReconcileModal';
import { downloadCfdiXmlFile } from './cfdi/cfdiXmlUploadHelpers';
import { isZeroNetCfdi } from '../shared/engine/auto-poliza-helpers';
import type { useVistaBoveda } from './AddCfdiView';

export function DialogosDeComprobantes(estado: ReturnType<typeof useVistaBoveda>) {
  const {
    toast, isSatMetadataOpen, setIsSatMetadataOpen, isBatchPreviewOpen, setIsBatchPreviewOpen,
    activeCompany, activeCompanyId, currentYear, currentPeriod, isPeriodLocked,
    isReadOnlyClient, xmlModalRef, contabilizarModalRef, simModalRef, contabilizarCfdi,
    setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi, isSimulatorOpen, setIsSimulatorOpen,
    operationAccountCode, setOperationAccountCode, counterAccountCode, setCounterAccountCode,
    selectedCfdiIds, previewInvoiceCfdi, setPreviewInvoiceCfdi, cfdis, accounts,
    affectableAccounts, uploadXmlMutation, autoPolizaMutation, batchContabilizarMutation,
    openContabilizarModal, handleDownloadSelectedXml, previewMovements, handleSimulateSubmit,
    batchGroupingMode, batchSegmentId, businessSegments
  } = estado;
  const remote = Boolean(estado.vaultWindow);
  const { preview, metadata, waiting } = estado.dialogs;
  const selected = remote ? preview ?? [] : cfdis.filter(c => selectedCfdiIds.has(c.id));
  return (
    <>
      <CfdiInvoicePreviewModal
        pilot={estado.addPilot}
        cfdi={previewInvoiceCfdi}
        accounts={accounts}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        onClose={() => setPreviewInvoiceCfdi(null)}
        onContabilizar={(cfdi) => openContabilizarModal(cfdi)}
        onDownloadXml={(cfdi) => downloadCfdiXmlFile(cfdi, toast)}
      />

      <CfdiContabilizarModal
        pilot={estado.addPilot}
        dialogRef={contabilizarModalRef}
        selectedCfdi={contabilizarCfdi}
        allCfdis={remote ? undefined : cfdis}
        operationAccountCode={operationAccountCode}
        setOperationAccountCode={setOperationAccountCode}
        counterAccountCode={counterAccountCode}
        setCounterAccountCode={setCounterAccountCode}
        affectableAccounts={affectableAccounts}
        previewMovements={previewMovements}
        isPending={autoPolizaMutation.isPending}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        onClose={() => setContabilizarCfdi(null)}
        onConfirm={(opts) => {
          if (contabilizarCfdi) {
            autoPolizaMutation.mutate({
              cfdiId: contabilizarCfdi.id,
              operationAccountCode: operationAccountCode || undefined,
              counterAccountCode: opts?.dropCounterAccount ? undefined : counterAccountCode || undefined,
              deductiblePct: opts?.deductiblePct,
              direction: contabilizarCfdi.direction,
              ...(opts?.allowEfos69B === true ? { allowEfos69B: true } : {}),
              ...(opts?.allowOverAppliedCredit === true ? { allowOverAppliedCredit: true } : {}),
              ...(opts?.businessSegmentId ? { businessSegmentId: opts.businessSegmentId } : {})
            });
          }
        }}
      />

      <CfdiXmlViewerModal dialogRef={xmlModalRef} selectedCfdi={xmlViewerCfdi} onDownloadXml={handleDownloadSelectedXml} onClose={() => setXmlViewerCfdi(null)} />

      <CfdiSimulatorModal
        dialogRef={simModalRef} isOpen={isSimulatorOpen} activeCompany={activeCompany} activeCompanyId={activeCompanyId}
        currentYear={currentYear} currentPeriod={currentPeriod} onSubmit={handleSimulateSubmit}
        isPending={uploadXmlMutation.isPending} onClose={() => setIsSimulatorOpen(false)}
      />

      {remote && waiting && !waiting.data && (
        <div role="status" className="flex items-center gap-3 p-3">
          {waiting.isError ? 'No se pudo cargar el conjunto completo.' : 'Consultando comprobantes…'}
          {waiting.isError && <button type="button" onClick={() => void waiting.refetch()}>Reintentar</button>}
          <button type="button" onClick={() => { setIsBatchPreviewOpen(false); setIsSatMetadataOpen(false); }}>Cancelar</button>
        </div>
      )}
      <SatMetadataReconcileModal isOpen={isSatMetadataOpen && (!remote || !!metadata)} cfdis={metadata ?? cfdis} company={activeCompany} onClose={() => setIsSatMetadataOpen(false)} />

      <CfdiBatchPreviewModal
        isOpen={isBatchPreviewOpen && selected.length > 0}
        onClose={() => setIsBatchPreviewOpen(false)}
        companyId={activeCompanyId}
        selectedCfdis={selected}
        groupingMode={batchGroupingMode}
        businessSegmentId={batchSegmentId}
        businessSegments={businessSegments}
        isPending={batchContabilizarMutation.isPending}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        onConfirm={(opts) => {
          setIsBatchPreviewOpen(false);
          const eligibleIds = selected
            .filter((c) => selectedCfdiIds.has(c.id) && !c.polizaId && c.statusSat !== 'CANCELADO' && c.tipoComprobante !== 'T' && !isZeroNetCfdi(c))
            .map((c) => c.id);
          if (eligibleIds.length === 0) return;
          batchContabilizarMutation.mutate({
            ids: eligibleIds,
            groupingMode: batchGroupingMode,
            ...(batchSegmentId ? { businessSegmentId: batchSegmentId } : {}),
            ...(opts.allowEfos69B ? { allowEfos69B: true } : {})
          });
        }}
      />
    </>
  );
}
