import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button, EmptyState, SectionCard } from '../components/ui';
import { CfdiInvoicePreviewModal } from './cfdi/preview/CfdiInvoicePreviewModal';
import { CfdiAlertsBanners } from './cfdi/CfdiAlertsBanners';
import { CfdiBatchActionBar } from './cfdi/CfdiBatchActionBar';
import { CfdiBatchPreviewModal } from './cfdi/CfdiBatchPreviewModal';
import { CfdiContabilizarModal } from './cfdi/CfdiContabilizarModal';
import { CfdiDropzoneBar } from './cfdi/CfdiDropzoneBar';
import { CfdiFilterBar } from './cfdi/CfdiFilterBar';
import { CfdiSimulatorModal } from './cfdi/CfdiSimulatorModal';
import { CfdiTable } from './cfdi/CfdiTable';
import { CfdiXmlViewerModal } from './cfdi/CfdiXmlViewerModal';
import { SatMetadataReconcileModal } from './cfdi/SatMetadataReconcileModal';
import { downloadCfdiXmlFile } from './cfdi/cfdiXmlUploadHelpers';
import { collectCancelledWithPolizaTargets, reverseCancelledCfdiPolizas } from '../lib/services/cfdi-reversal.service';
import { useAddCfdiManager } from './cfdi/useAddCfdiManager';
import { useAddCfdiKeyboardShortcuts } from './cfdi/useAddCfdiViewActions';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { useToast } from '../context/ToastContext';
import { useCompany } from '../context/CompanyContext';
import { usePersonal605Mode } from '../lib/regime-605-mode';
import { AddCfdi605View } from './cfdi/AddCfdi605View';
import { isZeroNetCfdi } from '../shared/engine/auto-poliza-helpers';
import { toFriendlyErrorMessage } from '../lib/friendly-error';

export function AddCfdiView() {
  const { activeCompany } = useCompany();
  return usePersonal605Mode(activeCompany).isPersonal605Active ? <AddCfdi605View /> : <AddCfdiFullView />;
}

function AddCfdiFullView() {
  const manager = useAddCfdiManager();
  const toast = useToast();
  const queryClient = useQueryClient();
  const reverseLock = useSubmitLock();
  const [isReversingCancelled, setIsReversingCancelled] = useState(false);
  const [dismissedCancelledIds, setDismissedCancelledIds] = useState<Set<string>>(() => new Set());
  const [isSatMetadataOpen, setIsSatMetadataOpen] = useState(false);
  const [isBatchPreviewOpen, setIsBatchPreviewOpen] = useState(false);

  const {
    activeCompany, activeCompanyId, currentYear, currentPeriod,
    isPeriodLocked, isReadOnlyClient,
    xmlModalRef, contabilizarModalRef, simModalRef, fileInputRef,
    tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter,
    statusSatFilter, setStatusSatFilter, formaPagoFilter, setFormaPagoFilter,
    searchQuery, setSearchQuery,
    contabilizarCfdi, setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi,
    isSimulatorOpen, setIsSimulatorOpen,
    operationAccountCode, setOperationAccountCode, counterAccountCode, setCounterAccountCode,
    selectedCfdiIds, setSelectedCfdiIds, previewInvoiceCfdi, setPreviewInvoiceCfdi,
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, isExportingZip, copiedUuid,
    confirmDeleteCfdiId, setConfirmDeleteCfdiId, hasActiveFilters, hasSecondaryFilters, resetFilters,
    showSoapFielPanel, setShowSoapFielPanel, periodScope, setPeriodScope,
    sortField, sortDir, toggleSort,
    cfdis, countInCurrentPeriod, countInCurrentYear, accounts, affectableAccounts, pendingCfdis,
    isLoading, isError, error, refetch, verifyingCfdiId,
    uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation,
    batchContabilizarMutation, batchDeleteMutation, verifySatMutation,
    verifySatBatchMutation, satBatchAlert, dismissSatBatchAlert,
    batchPartialAlert, dismissBatchPartialAlert,
    handleFileUpload, handleDrop, openContabilizarModal, openXmlViewer,
    handleCopyUuid, handleDownloadSelectedXml, previewMovements,
    filteredCfdis, filteredTotals, toggleSelectAll, toggleSelectOne,
    handleExportCsv, handleExportZipSelected, handleSimulateSubmit, onSoapDownloadSuccess, batchProgress,
    batchGroupingMode, setBatchGroupingMode, batchSegmentId, setBatchSegmentId, businessSegments,
    scopedCfdis, emitidosCount, recibidosCount
  } = manager;

  useAddCfdiKeyboardShortcuts({ fileInputRef, isReadOnlyClient: isReadOnlyClient || isPeriodLocked, setIsSimulatorOpen });

  useEffect(() => { setDismissedCancelledIds(new Set()); setIsBatchPreviewOpen(false); }, [activeCompanyId]);

  const cancelledWithPolizaCfdis = collectCancelledWithPolizaTargets({
    scopedCfdis, allCfdis: cfdis, satBatchAlerts: satBatchAlert?.alerts, dismissedIds: dismissedCancelledIds
  });

  const handleDismissCancelledAlert = () => {
    setDismissedCancelledIds((prev) => {
      const next = new Set(prev);
      for (const c of cancelledWithPolizaCfdis) next.add(c.id);
      return next;
    });
    dismissSatBatchAlert();
  };

  const handleReverseCancelledPoliza = async () => {
    if (isReversingCancelled || cancelledWithPolizaCfdis.length === 0) return;
    await reverseLock.runLocked(async () => {
      setIsReversingCancelled(true);
      try {
        let reverseSummary = { createdCount: 0, blockedConcentratedCount: 0, unlinkedCount: 0 };
        const createdCount = await reverseCancelledCfdiPolizas({
          companyId: activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient,
          targetCfdis: cancelledWithPolizaCfdis, queryClient, toast,
          onResult: (summary) => {
            reverseSummary = summary;
          }
        });
        if (
          reverseSummary.blockedConcentratedCount === 0 &&
          (createdCount > 0 || reverseSummary.unlinkedCount > 0)
        ) {
          handleDismissCancelledAlert();
        }
      } catch (err: unknown) {
        toast.error('Error al revertir póliza', toFriendlyErrorMessage(err, 'No se pudo revertir la póliza.'));
      } finally {
        setIsReversingCancelled(false);
      }
    });
  };

  const handleLocateCancelled = (alert: NonNullable<typeof satBatchAlert>) => {
    const firstCancelled = alert.alerts[0];
    if (!firstCancelled) return;
    resetFilters();
    setPeriodScope('ALL');
    setStatusSatFilter('CANCELADO_CON_POLIZA');
    setSearchQuery(alert.cancelledWithPolizaCount === 1 ? firstCancelled.uuid : '');
    requestAnimationFrame(() => {
      document.getElementById('cfdi-table-wrapper')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleLocateInvalidExchangeRate = () => {
    resetFilters();
    setStatusSatFilter('TC_INVALIDO');
    requestAnimationFrame(() => {
      document.getElementById('cfdi-table-wrapper')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="space-y-4">
      <CfdiAlertsBanners
        isReadOnlyClient={isReadOnlyClient}
        isPeriodLocked={isPeriodLocked}
        currentPeriod={currentPeriod}
        currentYear={currentYear}
        satBatchAlert={satBatchAlert}
        cancelledWithPolizaCount={cancelledWithPolizaCfdis.length}
        isReversingCancelled={isReversingCancelled}
        onReverseCancelledPoliza={() => void handleReverseCancelledPoliza()}
        onDismissCancelledAlert={handleDismissCancelledAlert}
        onLocateCancelled={handleLocateCancelled}
        onDismissSatBatchAlert={dismissSatBatchAlert}
        batchPartialAlert={batchPartialAlert}
        onDismissBatchPartialAlert={dismissBatchPartialAlert}
        invalidExchangeRateCount={scopedCfdis.filter((c) => c.tipoCambioInvalido === true).length}
        onLocateInvalidExchangeRate={handleLocateInvalidExchangeRate}
      />

      <CfdiDropzoneBar
        isDragging={isDragging} setIsDragging={setIsDragging}
        isUploadingFiles={isUploadingFiles} uploadBatchProgress={uploadBatchProgress}
        handleDrop={handleDrop} fileInputRef={fileInputRef} handleFileUpload={handleFileUpload}
        pendingCfdisCount={pendingCfdis.length} isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnlyClient}
        isBatchContabilizarPending={batchContabilizarMutation.isPending} batchProgress={batchProgress}
        batchGroupingMode={batchGroupingMode}
        onBatchContabilizarPending={() =>
          batchContabilizarMutation.mutate({ ids: pendingCfdis.map((c) => c.id), groupingMode: batchGroupingMode })
        }
        showSoapFielPanel={showSoapFielPanel} setShowSoapFielPanel={setShowSoapFielPanel}
        onExportCsv={handleExportCsv} onExportZip={() => void handleExportZipSelected()}
        isExportingZip={isExportingZip} hasVisibleCfdis={filteredCfdis.length > 0}
        onOpenSimulator={() => setIsSimulatorOpen(true)}
        onOpenSatMetadata={() => setIsSatMetadataOpen(true)}
        activeCompany={activeCompany} activeCompanyId={activeCompanyId}
        currentYear={currentYear} currentPeriod={currentPeriod} onSoapDownloadSuccess={onSoapDownloadSuccess}
        tab={tab} setTab={setTab} totalCfdisCount={scopedCfdis.length}
        emitidosCount={emitidosCount} recibidosCount={recibidosCount}
      />

      <CfdiBatchActionBar
        selectedCfdiIds={selectedCfdiIds}
        onClearSelection={() => setSelectedCfdiIds(new Set())}
        isBatchContabilizarPending={batchContabilizarMutation.isPending}
        batchProgress={batchProgress}
        batchGroupingMode={batchGroupingMode}
        onChangeBatchGroupingMode={setBatchGroupingMode}
        businessSegments={businessSegments}
        batchSegmentId={batchSegmentId}
        onChangeBatchSegmentId={setBatchSegmentId}
        onBatchContabilizarSelected={() => setIsBatchPreviewOpen(true)}
        isVerifySatBatchPending={verifySatBatchMutation.isPending}
        onVerifySatBatchSelected={() => verifySatBatchMutation.mutate(Array.from(selectedCfdiIds))}
        isExportZipPending={isExportingZip}
        onExportZipSelected={() => void handleExportZipSelected()}
        isBatchDeletePending={batchDeleteMutation.isPending}
        onBatchDeleteSelected={() => batchDeleteMutation.mutate(Array.from(selectedCfdiIds))}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
      />

      <CfdiFilterBar
        periodScope={periodScope} setPeriodScope={setPeriodScope}
        currentPeriod={currentPeriod} currentYear={currentYear}
        countInCurrentPeriod={countInCurrentPeriod} totalCfdisCount={scopedCfdis.length} allYearCount={countInCurrentYear}
        tab={tab} searchQuery={searchQuery} setSearchQuery={setSearchQuery}
        tipoFilter={tipoFilter} setTipoFilter={setTipoFilter} metodoFilter={metodoFilter} setMetodoFilter={setMetodoFilter}
        statusSatFilter={statusSatFilter} setStatusSatFilter={setStatusSatFilter}
        formaPagoFilter={formaPagoFilter} setFormaPagoFilter={setFormaPagoFilter}
        filteredCount={filteredCfdis.length} onResetFilters={resetFilters}
      />

      <SectionCard id="cfdi-table-wrapper" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
        {isError ? (
          <div role="alert">
            <EmptyState
              tone="red"
              icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
              title="Error al cargar la Bóveda Digital ADD"
              description={toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')}
              actions={
                <Button variant="primary" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
                  Reintentar
                </Button>
              }
            />
          </div>
        ) : (
          <CfdiTable
            filteredCfdis={filteredCfdis}
            totalPeriodCfdisCount={scopedCfdis.length}
            isLoading={isLoading}
            selectedCfdiIds={selectedCfdiIds}
            toggleSelectAll={toggleSelectAll}
            toggleSelectOne={toggleSelectOne}
            copiedUuid={copiedUuid}
            handleCopyUuid={handleCopyUuid}
            onPreviewInvoice={(cfdi) => setPreviewInvoiceCfdi(cfdi)}
            onOpenContabilizarModal={openContabilizarModal}
            onOpenXmlViewer={openXmlViewer}
            onVerifySat={(id) => verifySatMutation.mutate(id)}
            isVerifySatPending={verifySatMutation.isPending}
            verifyingCfdiId={verifyingCfdiId}
            confirmDeleteCfdiId={confirmDeleteCfdiId}
            setConfirmDeleteCfdiId={setConfirmDeleteCfdiId}
            onConfirmDelete={(id) => deleteCfdiMutation.mutate(id)}
            isDeletePending={deleteCfdiMutation.isPending}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            filteredTotals={filteredTotals}
            hasActiveFilters={hasActiveFilters}
            hasSecondaryFilters={hasSecondaryFilters}
            sortField={sortField}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            tab={tab}
            periodScope={periodScope}
            currentYear={currentYear}
            countInCurrentYear={countInCurrentYear}
            onViewAllYear={() => setPeriodScope('ALL')}
            onResetFilters={resetFilters}
            onOpenSatDownload={() => {
              setShowSoapFielPanel(true);
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  document.getElementById('sat-soap-fiel-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
              });
            }}
            onUploadXmlClick={() => fileInputRef.current?.click()}
          />
        )}
      </SectionCard>

      <CfdiInvoicePreviewModal
        cfdi={previewInvoiceCfdi}
        accounts={accounts}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        onClose={() => setPreviewInvoiceCfdi(null)}
        onContabilizar={(cfdi) => openContabilizarModal(cfdi)}
        onDownloadXml={(cfdi) => downloadCfdiXmlFile(cfdi, toast)}
      />

      <CfdiContabilizarModal
        dialogRef={contabilizarModalRef}
        selectedCfdi={contabilizarCfdi}
        allCfdis={cfdis}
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

      <SatMetadataReconcileModal isOpen={isSatMetadataOpen} cfdis={cfdis} company={activeCompany} onClose={() => setIsSatMetadataOpen(false)} />

      <CfdiBatchPreviewModal
        isOpen={isBatchPreviewOpen}
        onClose={() => setIsBatchPreviewOpen(false)}
        companyId={activeCompanyId}
        selectedCfdis={cfdis.filter((c) => selectedCfdiIds.has(c.id))}
        groupingMode={batchGroupingMode}
        businessSegmentId={batchSegmentId}
        businessSegments={businessSegments}
        isPending={batchContabilizarMutation.isPending}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        onConfirm={(opts) => {
          setIsBatchPreviewOpen(false);
          const eligibleIds = cfdis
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
    </div>
  );
}
