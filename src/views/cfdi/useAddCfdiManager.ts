import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import type { CfdiDocument } from '../../shared/types';
import {
  buildContabilizarPreviewMovements,
  downloadCfdiXmlFile,
  extractXmlStringsFromFiles,
  resolveDefaultAccountsForCfdi,
  uploadXmlsInSequentialBatches,
  type UploadBatchProgress
} from './cfdiXmlUploadHelpers';
import { exportCfdisCsv } from './exportCfdisCsv';
import { detectRelatedIsPpd } from './cfdiContabilizarOptions';
import { exportCfdisZip } from './exportCfdisZip';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { BatchPartialAlertData } from './CfdiAlertsBanners';
import { buildBatchXmlUploadFeedback } from './cfdiXmlBatchFeedback';
import { useAddCfdiMutations } from './useAddCfdiMutations';
import { useAddCfdiEscapeSelection, useSoapPanelUrlSync } from './useAddCfdiViewActions';
import { useCfdiFilters } from './useCfdiFilters';
import { useBeforeUnloadGuard, useCfdiSelection, useCloud69BSync } from './useCfdiSelection';

export function useAddCfdiManager() {
  const { activeCompany, activeCompanyId, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient } = useCompany();
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient);
  const queryClient = useQueryClient();
  const toast = useToast();
  const uploadLock = useSubmitLock();

  const xmlModalRef = useRef<HTMLDialogElement>(null);
  const contabilizarModalRef = useRef<HTMLDialogElement>(null);
  const simModalRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [contabilizarCfdi, setContabilizarCfdi] = useState<CfdiDocument | null>(null);
  const [xmlViewerCfdi, setXmlViewerCfdi] = useState<CfdiDocument | null>(null);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [operationAccountCode, setOperationAccountCode] = useState<string>('');
  const [counterAccountCode, setCounterAccountCode] = useState<string>('');
  const [previewInvoiceCfdi, setPreviewInvoiceCfdi] = useState<CfdiDocument | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [uploadBatchProgress, setUploadBatchProgress] = useState<UploadBatchProgress | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [copiedUuid, setCopiedUuid] = useState<string | null>(null);
  const [confirmDeleteCfdiId, setConfirmDeleteCfdiId] = useState<string | null>(null);
  const [batchGroupingMode, setBatchGroupingMode] = useState<BatchPolizaGroupingMode>('PER_CFDI');
  const [batchSegmentId, setBatchSegmentId] = useState<string>('');
  const [uploadPartialAlert, setUploadPartialAlert] = useState<BatchPartialAlertData | null>(null);
  const [showSoapFielPanel, setShowSoapFielPanel] = useState(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search);
    return p.get('sat') === 'open' || p.get('openSat') === 'true';
  });

  useEffect(() => {
    setContabilizarCfdi(null);
    setXmlViewerCfdi(null);
    setConfirmDeleteCfdiId(null);
    setPreviewInvoiceCfdi(null);
    setIsSimulatorOpen(false);
    setUploadPartialAlert(null);
    setBatchSegmentId('');
  }, [activeCompanyId]);

  useBeforeUnloadGuard(isUploadingFiles);
  useSoapPanelUrlSync({ isReadOnlyClient, setShowSoapFielPanel });

  const currentYear = activeCompany?.currentYear ?? 2026;
  const currentPeriod = activeCompany?.currentPeriod ?? 10;
  const currentPeriodPrefix = `${currentYear}-${String(currentPeriod).padStart(2, '0')}`;

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  const { data: cfdis = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['cfdis', activeCompanyId],
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  useCloud69BSync(activeCompanyId, cfdis);

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const { data: businessSegments = [] } = useQuery({
    queryKey: ['business-segments', activeCompanyId],
    queryFn: () => ronda11Client.listBusinessSegments(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const {
    pendingCfdis,
    filters: {
      tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter,
      statusSatFilter, setStatusSatFilter, formaPagoFilter, setFormaPagoFilter,
      searchQuery, setSearchQuery, periodScope, setPeriodScope,
      sortField, sortDir, toggleSort,
      countInCurrentPeriod, countInCurrentYear, scopedCfdis, emitidosCount, recibidosCount,
      filteredCfdis, sortedCfdis, filteredTotals
    }
  } = useCfdiFilters(cfdis, currentPeriodPrefix);

  const {
    selectedCfdiIds,
    setSelectedCfdiIds,
    toggleSelectAll,
    toggleSelectOne
  } = useCfdiSelection(sortedCfdis, activeCompanyId);

  const affectableAccounts = useMemo(
    () => accounts.filter((a) => a.isAffectable),
    [accounts]
  );

  const {
    uploadXmlMutation,
    autoPolizaMutation,
    deleteCfdiMutation,
    batchContabilizarMutation,
    batchDeleteMutation,
    verifySatMutation,
    verifySatBatchMutation,
    satBatchAlert,
    dismissSatBatchAlert,
    batchPartialAlert,
    dismissBatchPartialAlert,
    batchProgress
  } = useAddCfdiMutations({
    activeCompanyId,
    isPeriodLocked,
    isReadOnlyClient,
    currentYear,
    currentPeriod,
    onUploadXmlSuccess: () => setIsSimulatorOpen(false),
    onAutoPolizaSuccess: () => setContabilizarCfdi(null),
    setConfirmDeleteCfdiId,
    setSelectedCfdiIds
  });

  const processXmlFiles = async (fileList: FileList | File[]) => {
    if (isReadOnlyClient) return;
    await uploadLock.runLocked(async () => {
      setIsUploadingFiles(true);
      let ranBatch = false;
      try {
        const boundedXmls = await extractXmlStringsFromFiles(fileList, toast);
        if (boundedXmls.length === 0) {
          toast.warning('No se encontraron archivos XML válidos.');
          return;
        }

        if (boundedXmls.length === 1 && boundedXmls[0]) {
          await uploadXmlMutation.mutateAsync({
            companyId: activeCompanyId,
            xmlRaw: boundedXmls[0]
          });
          return;
        }

        ranBatch = true;
        setUploadPartialAlert(null);
        const res = await uploadXmlsInSequentialBatches({
          companyId: activeCompanyId,
          xmls: boundedXmls,
          toast,
          onProgress: setUploadBatchProgress
        });
        setUploadPartialAlert(buildBatchXmlUploadFeedback(res, boundedXmls.length, toast));
      } finally {
        if (ranBatch) {
          invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard']);
        }
        setUploadBatchProgress(null);
        setIsUploadingFiles(false);
      }
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      try {
        await processXmlFiles(e.target.files);
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el archivo XML.'));
      } finally {
        e.target.value = '';
      }
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      try {
        await processXmlFiles(e.dataTransfer.files);
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el archivo XML.'));
      }
    }
  };

  const openContabilizarModal = (cfdi: CfdiDocument) => {
    if (isWriteBlocked) return;
    setContabilizarCfdi(cfdi);
    let defaults = { operationAccountCode: '', counterAccountCode: '' };
    try {
      defaults = resolveDefaultAccountsForCfdi(cfdi, accounts, {
        relatedIsPpd: cfdi.tipoComprobante === 'E' ? detectRelatedIsPpd(cfdi, cfdis) : undefined
      });
    } catch {
      defaults = { operationAccountCode: '', counterAccountCode: '' };
    }
    setOperationAccountCode(defaults.operationAccountCode);
    setCounterAccountCode(defaults.counterAccountCode);
  };

  const openXmlViewer = (cfdi: CfdiDocument) => {
    setXmlViewerCfdi(cfdi);
  };

  const handleCopyUuid = (uuid: string) => {
    navigator.clipboard?.writeText(uuid);
    setCopiedUuid(uuid);
    setTimeout(() => setCopiedUuid(null), 1800);
  };

  const handleDownloadSelectedXml = () => {
    if (!xmlViewerCfdi) return;
    void downloadCfdiXmlFile(xmlViewerCfdi, toast);
  };

  const previewMovements = useMemo(
    () =>
      buildContabilizarPreviewMovements(
        contabilizarCfdi,
        affectableAccounts,
        operationAccountCode,
        counterAccountCode
      ),
    [contabilizarCfdi, operationAccountCode, counterAccountCode, affectableAccounts]
  );

  const hasSecondaryFilters =
    tipoFilter !== 'ALL' || metodoFilter !== 'ALL' ||
    statusSatFilter !== 'ALL' || formaPagoFilter !== 'ALL' || searchQuery.trim().length > 0;
  const hasActiveFilters = tab !== 'ALL' || hasSecondaryFilters;

  const isAnyBatchPending =
    batchContabilizarMutation.isPending ||
    verifySatBatchMutation.isPending ||
    isExportingZip ||
    batchDeleteMutation.isPending;

  useAddCfdiEscapeSelection({
    selectedCount: selectedCfdiIds.size,
    isAnyBatchPending,
    clearSelection: () => setSelectedCfdiIds(new Set())
  });

  const resetFilters = () => {
    setTab('ALL');
    setTipoFilter('ALL');
    setMetodoFilter('ALL');
    setStatusSatFilter('ALL');
    setFormaPagoFilter('ALL');
    setSearchQuery('');
  };

  const handleExportCsv = () => {
    exportCfdisCsv(filteredCfdis, activeCompany?.rfc || 'Empresa', currentYear, currentPeriod, toast);
  };

  const handleExportZipSelected = async () => {
    if (isExportingZip) return;
    const selected = filteredCfdis.filter((c) => selectedCfdiIds.has(c.id));
    const targets = selected.length > 0 ? selected : filteredCfdis;
    setIsExportingZip(true);
    try {
      await exportCfdisZip(targets, activeCompany?.rfc || 'Empresa', currentYear, currentPeriod, toast);
    } catch (err: unknown) {
      toast.error('Error al exportar ZIP', toFriendlyErrorMessage(err, 'No se pudo generar el archivo ZIP de CFDIs.'));
    } finally {
      setIsExportingZip(false);
    }
  };

  const onSoapDownloadSuccess = (msg: string) => {
    invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard']);
    toast.success('Descarga SAT Exitosa', msg);
  };

  const handleSimulateSubmit = (payload: ForeignNoCfdiPayload) => {
    if (isReadOnlyClient) return;
    uploadXmlMutation.mutate(payload, {
      onError: (err: unknown) => {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo registrar el comprobante.'));
      }
    });
  };

  return {
    activeCompany, activeCompanyId, currentYear, currentPeriod,
    isPeriodLocked, isReadOnlyClient, isWriteBlocked,
    xmlModalRef, contabilizarModalRef, simModalRef, fileInputRef,
    tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter,
    statusSatFilter, setStatusSatFilter, formaPagoFilter, setFormaPagoFilter,
    searchQuery, setSearchQuery,
    contabilizarCfdi, setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi,
    isSimulatorOpen, setIsSimulatorOpen,
    operationAccountCode, setOperationAccountCode, counterAccountCode, setCounterAccountCode,
    selectedCfdiIds, setSelectedCfdiIds, previewInvoiceCfdi, setPreviewInvoiceCfdi,
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, isExportingZip,
    copiedUuid, confirmDeleteCfdiId, setConfirmDeleteCfdiId,
    hasActiveFilters, hasSecondaryFilters, resetFilters,
    showSoapFielPanel, setShowSoapFielPanel, periodScope, setPeriodScope,
    sortField, sortDir, toggleSort,
    cfdis, countInCurrentPeriod, countInCurrentYear, accounts, affectableAccounts, pendingCfdis, isLoading, isError, error, refetch,
    verifyingCfdiId: verifySatMutation.isPending ? verifySatMutation.variables ?? null : null,
    uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation,
    batchContabilizarMutation, batchDeleteMutation, verifySatMutation,
    verifySatBatchMutation, satBatchAlert, dismissSatBatchAlert,
    batchPartialAlert: uploadPartialAlert ?? batchPartialAlert,
    dismissBatchPartialAlert: () => { setUploadPartialAlert(null); dismissBatchPartialAlert(); },
    processXmlFiles, handleFileUpload, handleDrop,
    openContabilizarModal, openXmlViewer, handleCopyUuid, handleDownloadSelectedXml,
    previewMovements, filteredCfdis, sortedCfdis, filteredTotals,
    toggleSelectAll, toggleSelectOne, handleExportCsv, handleExportZipSelected,
    handleSimulateSubmit, onSoapDownloadSuccess, batchProgress,
    batchGroupingMode, setBatchGroupingMode, batchSegmentId, setBatchSegmentId, businessSegments,
    scopedCfdis, emitidosCount, recibidosCount
  };
}
