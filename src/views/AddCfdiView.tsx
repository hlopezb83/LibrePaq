import { useEffect, useState } from 'react';
import { useSearch } from '@tanstack/react-router';
import { ConsultaComprobante } from './cfdi/ConsultaComprobante';
import { useQueryClient } from '@tanstack/react-query';
import { collectCancelledWithPolizaTargets, reverseCancelledCfdiPolizas } from '../lib/services/cfdi-reversal.service';
import { useVaultDialogs } from './cfdi/useVaultDialogs';
import { useAddCfdiManager } from './cfdi/useAddCfdiManager';
import { useAddCfdiKeyboardShortcuts } from './cfdi/useAddCfdiViewActions';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { useToast } from '../context/ToastContext';
import { useCompany } from '../context/CompanyContext';
import { usePersonal605Mode } from '../lib/regime-605-mode';
import { AddCfdi605View } from './cfdi/AddCfdi605View';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import { VistaBoveda } from './VistaBoveda';

// Una liga de consulta no monta la carga de XML, descargas del SAT ni acciones masivas.
export function AddCfdiRoute() {
  const { uuid, companyId } = useSearch({ from: '/add' });
  return uuid ? <ConsultaComprobante uuid={uuid} company={companyId} /> : <AddCfdiView />;
}

export function AddCfdiView() {
  const { activeCompany, actorId, effectiveCompanyRole, isReadOnlySupportMode } = useCompany();
  const key = [activeCompany?.id, actorId, effectiveCompanyRole, isReadOnlySupportMode].join('/');
  return usePersonal605Mode(activeCompany).isPersonal605Active ? <AddCfdi605View /> : <AddCfdiFullView key={key} />;
}

export function useVistaBoveda() {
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

  const dialogs = useVaultDialogs(activeCompanyId, manager.vaultWindow, selectedCfdiIds, isBatchPreviewOpen, isSatMetadataOpen);
  useAddCfdiKeyboardShortcuts({ fileInputRef, isReadOnlyClient: isReadOnlyClient || isPeriodLocked, setIsSimulatorOpen });

  useEffect(() => { setDismissedCancelledIds(new Set()); setIsBatchPreviewOpen(false); }, [activeCompanyId]);

  const alerts = collectCancelledWithPolizaTargets({
    scopedCfdis, allCfdis: cfdis, satBatchAlerts: satBatchAlert?.alerts, dismissedIds: dismissedCancelledIds
  });

  const merged = new Map(alerts.map(c => [c.id, c]));
  for (const c of manager.vaultIndex?.cancelled ?? []) if (!dismissedCancelledIds.has(c.id)) merged.set(c.id, c);
  const cancelledWithPolizaCfdis = [...merged.values()];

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
          targetCfdis: cancelledWithPolizaCfdis, queryClient,
          onResult: (summary) => {
            reverseSummary = summary;
          },
          onNotifications: (items) => {
            for (const n of items) {
              if (n.type === 'error') toast.error(n.title, n.description);
              else if (n.type === 'warning') toast.warning(n.title, n.description);
              else if (n.type === 'info') toast.info(n.title, n.description);
              else toast.success(n.title, n.description);
            }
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

  return {
    dialogs, consultaPago: manager.consultaPago, addPilot: manager.addPilot, vaultIndex: manager.vaultIndex, vaultWindow: manager.vaultWindow,
    toast, isReversingCancelled, isSatMetadataOpen, setIsSatMetadataOpen, isBatchPreviewOpen,
    setIsBatchPreviewOpen, activeCompany, activeCompanyId, currentYear, currentPeriod,
    isPeriodLocked, isReadOnlyClient, xmlModalRef, contabilizarModalRef, simModalRef,
    fileInputRef, tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter,
    statusSatFilter, setStatusSatFilter, formaPagoFilter, setFormaPagoFilter, searchQuery,
    setSearchQuery, contabilizarCfdi, setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi,
    isSimulatorOpen, setIsSimulatorOpen, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, selectedCfdiIds, setSelectedCfdiIds,
    previewInvoiceCfdi, setPreviewInvoiceCfdi, isDragging, setIsDragging, isUploadingFiles,
    uploadBatchProgress, isExportingZip, copiedUuid, confirmDeleteCfdiId,
    setConfirmDeleteCfdiId, hasActiveFilters, hasSecondaryFilters, resetFilters,
    showSoapFielPanel, setShowSoapFielPanel, periodScope, setPeriodScope, sortField, sortDir,
    toggleSort, cfdis, countInCurrentPeriod, countInCurrentYear, accounts, affectableAccounts,
    pendingCfdis, isLoading, isError, error, refetch, verifyingCfdiId, uploadXmlMutation,
    autoPolizaMutation, deleteCfdiMutation, batchContabilizarMutation, batchDeleteMutation,
    verifySatMutation, verifySatBatchMutation, satBatchAlert, dismissSatBatchAlert,
    batchPartialAlert, dismissBatchPartialAlert, handleFileUpload, handleDrop,
    openContabilizarModal, openXmlViewer, handleCopyUuid, handleDownloadSelectedXml,
    previewMovements, filteredCfdis, filteredTotals, toggleSelectAll, toggleSelectOne,
    handleExportCsv, handleExportZipSelected, handleSimulateSubmit, onSoapDownloadSuccess,
    batchProgress, batchGroupingMode, setBatchGroupingMode, batchSegmentId, setBatchSegmentId,
    businessSegments, scopedCfdis, emitidosCount, recibidosCount, cancelledWithPolizaCfdis,
    handleDismissCancelledAlert, handleReverseCancelledPoliza, handleLocateCancelled,
    handleLocateInvalidExchangeRate
  };
}

function AddCfdiFullView() {
  const estado = useVistaBoveda();
  return <VistaBoveda {...estado} />;
}
