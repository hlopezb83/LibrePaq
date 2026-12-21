import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { CfdiDocument } from '../../shared/types';
import {
  buildContabilizarPreviewMovements,
  downloadCfdiXmlFile,
  resolveDefaultAccountsForCfdi
} from './cfdiXmlUploadHelpers';
import { detectRelatedIsPpd } from './cfdiContabilizarOptions';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { useAddCfdiMutations } from './useAddCfdiMutations';
import { useAddCfdiEscapeSelection, useSoapPanelUrlSync } from './useAddCfdiViewActions';
import { useVaultBlocks } from './useVaultBlocks';
import { useCfdiSelection } from './useCfdiSelection';
import { useCfdiUploadAndExport } from './useCfdiUploadAndExport';

export function useAddCfdiManager() {
  const { activeCompany, activeCompanyId, actorId, effectiveCompanyRole, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient } = useCompany();
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient);
  const queryClient = useQueryClient();
  const toast = useToast();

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
  const { copiedKey: copiedUuid, copy: copyUuid } = useCopyToClipboard<string>(1800);
  const [confirmDeleteCfdiId, setConfirmDeleteCfdiId] = useState<string | null>(null);
  const [batchGroupingMode, setBatchGroupingMode] = useState<BatchPolizaGroupingMode>('PER_CFDI');
  const [batchSegmentId, setBatchSegmentId] = useState<string>('');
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
    setBatchSegmentId('');
  }, [activeCompanyId]);

  useSoapPanelUrlSync({ isReadOnlyClient, setShowSoapFielPanel });

  const currentYear = activeCompany?.currentYear ?? 2026;
  const currentPeriod = activeCompany?.currentPeriod ?? 10;
  const actor = [actorId, effectiveCompanyRole, isReadOnlyClient].join('/');

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  const vault = useVaultBlocks(activeCompanyId, currentYear, currentPeriod, actor);
  const { cfdis, isLoading, isError, error, refetch } = vault;

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const { data: businessSegments = [] } = useQuery({
    queryKey: ['business-segments', activeCompanyId],
    queryFn: () => apiClient.listBusinessSegments(activeCompanyId),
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
  } = vault;

  const { selectedCfdiIds, setSelectedCfdiIds, toggleSelectAll, toggleSelectOne } = useCfdiSelection(sortedCfdis, activeCompanyId, vault.data?.ids, vault.remote && !vault.data);
  const affectableAccounts = useMemo(() => accounts.filter((a) => a.isAffectable), [accounts]);

  const {
    uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation,
    batchContabilizarMutation, batchDeleteMutation, verifySatMutation, verifySatBatchMutation,
    satBatchAlert, dismissSatBatchAlert, batchPartialAlert, dismissBatchPartialAlert, batchProgress
  } = useAddCfdiMutations({
    activeCompanyId, isPeriodLocked, isReadOnlyClient, currentYear, currentPeriod,
    onUploadXmlSuccess: () => setIsSimulatorOpen(false),
    onAutoPolizaSuccess: () => setContabilizarCfdi(null),
    setConfirmDeleteCfdiId, setSelectedCfdiIds
  });

  const {
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, isExportingZip,
    uploadPartialAlert, setUploadPartialAlert, processXmlFiles, handleFileUpload, handleDrop,
    handleExportCsv, handleExportZipSelected
  } = useCfdiUploadAndExport({
    activeCompanyId, companyRfc: activeCompany?.rfc, currentYear, currentPeriod,
    isReadOnlyClient, filteredCfdis, selectedCfdiIds, exportIds: vault.data?.ids,
    uploadSingleXml: (payload) => uploadXmlMutation.mutateAsync(payload)
  });
  const openContabilizarModal = async (cfdi: CfdiDocument) => {
    if (isWriteBlocked) return;
    let related = cfdis;
    if (vault.remote && (cfdi.tipoComprobante === 'E' || cfdi.tipoComprobante === 'P')) {
      try {
        related = await queryClient.fetchQuery({ queryKey: ['cfdis', activeCompanyId],
          queryFn: () => apiClient.getCfdis(activeCompanyId), gcTime: 0 });
      } catch (error) {
        toast.error('No se pudieron comprobar las facturas relacionadas', toFriendlyErrorMessage(error));
        return;
      }
    }
    setContabilizarCfdi(cfdi);
    let defaults: { operationAccountCode: string; counterAccountCode: string };
    try {
      defaults = resolveDefaultAccountsForCfdi(cfdi, accounts, {
        relatedIsPpd: cfdi.tipoComprobante === 'E' ? detectRelatedIsPpd(cfdi, related) : undefined
      });
    } catch {
      defaults = { operationAccountCode: '', counterAccountCode: '' };
    }
    setOperationAccountCode(defaults.operationAccountCode);
    setCounterAccountCode(defaults.counterAccountCode);
  };
  const handleCopyUuid = (uuid: string) => void copyUuid(uuid, uuid);
  const previewMovements = useMemo(
    () => buildContabilizarPreviewMovements(contabilizarCfdi, affectableAccounts, operationAccountCode, counterAccountCode),
    [contabilizarCfdi, operationAccountCode, counterAccountCode, affectableAccounts]
  );

  const hasSecondaryFilters =
    tipoFilter !== 'ALL' || metodoFilter !== 'ALL' || statusSatFilter !== 'ALL' || formaPagoFilter !== 'ALL' || searchQuery.trim().length > 0;
  const hasActiveFilters = tab !== 'ALL' || hasSecondaryFilters;
  const isAnyBatchPending = batchContabilizarMutation.isPending || verifySatBatchMutation.isPending || isExportingZip || batchDeleteMutation.isPending;
  useAddCfdiEscapeSelection({ selectedCount: selectedCfdiIds.size, isAnyBatchPending, clearSelection: () => setSelectedCfdiIds(new Set()) });
  const resetFilters = () => {
    setTab('ALL'); setTipoFilter('ALL'); setMetodoFilter('ALL'); setStatusSatFilter('ALL'); setFormaPagoFilter('ALL'); setSearchQuery('');
  };
  const onSoapDownloadSuccess = (msg: string) => {
    invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard']);
    toast.success('Descarga SAT Exitosa', msg);
  };
  const handleSimulateSubmit = (payload: ForeignNoCfdiPayload) => {
    if (isReadOnlyClient) return;
    uploadXmlMutation.mutate(payload, {
      onError: (err: unknown) => toast.error(toFriendlyErrorMessage(err, 'No se pudo registrar el comprobante.'))
    });
  };

  return {
    vaultIndex: vault.data, vaultWindow: vault.view,
    activeCompany, activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient, isWriteBlocked,
    xmlModalRef, contabilizarModalRef, simModalRef, fileInputRef,
    tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter, statusSatFilter, setStatusSatFilter,
    formaPagoFilter, setFormaPagoFilter, searchQuery, setSearchQuery,
    contabilizarCfdi, setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi, isSimulatorOpen, setIsSimulatorOpen,
    operationAccountCode, setOperationAccountCode, counterAccountCode, setCounterAccountCode,
    selectedCfdiIds, setSelectedCfdiIds, previewInvoiceCfdi, setPreviewInvoiceCfdi,
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, isExportingZip,
    copiedUuid, confirmDeleteCfdiId, setConfirmDeleteCfdiId, hasActiveFilters, hasSecondaryFilters, resetFilters,
    showSoapFielPanel, setShowSoapFielPanel, periodScope, setPeriodScope, sortField, sortDir, toggleSort,
    cfdis, countInCurrentPeriod, countInCurrentYear, accounts, affectableAccounts, pendingCfdis, isLoading, isError, error, refetch,
    verifyingCfdiId: verifySatMutation.isPending ? verifySatMutation.variables ?? null : null,
    uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation, batchContabilizarMutation, batchDeleteMutation,
    verifySatMutation, verifySatBatchMutation, satBatchAlert, dismissSatBatchAlert,
    batchPartialAlert: uploadPartialAlert ?? batchPartialAlert,
    dismissBatchPartialAlert: () => { setUploadPartialAlert(null); dismissBatchPartialAlert(); },
    processXmlFiles, handleFileUpload, handleDrop, openContabilizarModal,
    openXmlViewer: (cfdi: CfdiDocument) => setXmlViewerCfdi(cfdi),
    handleCopyUuid,
    handleDownloadSelectedXml: () => { if (xmlViewerCfdi) void downloadCfdiXmlFile(xmlViewerCfdi, toast); },
    previewMovements, filteredCfdis, sortedCfdis, filteredTotals, toggleSelectAll, toggleSelectOne,
    handleExportCsv, handleExportZipSelected, handleSimulateSubmit, onSoapDownloadSuccess, batchProgress,
    batchGroupingMode, setBatchGroupingMode, batchSegmentId, setBatchSegmentId, businessSegments,
    scopedCfdis, emitidosCount, recibidosCount
  };
}
