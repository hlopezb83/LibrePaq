import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAddCfdiScope } from './useAddCfdiScope';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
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
import { useConsultaMesPago } from './useConsultaMesPago';
import { useCfdiSelection } from './useCfdiSelection';
import { useCfdiUploadAndExport } from './useCfdiUploadAndExport';

export function useAddCfdiManager() {
  const { activeCompany, activeCompanyId, actorId, effectiveCompanyRole, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient } = useCompany();
  const currentYear = activeCompany?.currentYear ?? 2026;
  const consulta = useConsultaMesPago(activeCompanyId, currentYear, activeCompany?.currentPeriod ?? 10);
  const { currentPeriod } = consulta;
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient || consulta.soloConsulta);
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
  }, [activeCompanyId, currentYear, currentPeriod]);

  useSoapPanelUrlSync({ isReadOnlyClient, setShowSoapFielPanel });

  const actor = [actorId, effectiveCompanyRole, isReadOnlyClient].join('/');

  const { addPilot, isPeriodLocked, isWriteBlocked, accounts, affectableAccounts, businessSegments } = useAddCfdiScope({
    activeCompanyId, currentYear, currentPeriod, actor, isReadOnlyClient
  });
  const vault = useVaultBlocks(activeCompanyId, currentYear, currentPeriod, actor);
  const { cfdis, isLoading, isError, error, refetch, pendingCfdis } = vault;
  const { periodScope, setPeriodScope, filteredCfdis, sortedCfdis } = vault.filters;

  const { selectedCfdiIds, setSelectedCfdiIds, toggleSelectAll, toggleSelectOne } = useCfdiSelection(sortedCfdis, activeCompanyId, vault.data?.ids, vault.remote && !vault.data);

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
  const openRequest = useRef(0);
  useEffect(() => { openRequest.current += 1; }, [activeCompanyId, currentYear, currentPeriod, isWriteBlocked]);
  const openContabilizarModal = async (cfdi: CfdiDocument) => {
    if (isWriteBlocked || cfdi.companyId !== activeCompanyId || cfdi.repSustituto) return;
    const request = ++openRequest.current;
    let related = cfdis;
    if (vault.remote && (cfdi.tipoComprobante === 'E' || cfdi.tipoComprobante === 'P')) {
      try {
        const [all, current] = await Promise.all([
          queryClient.fetchQuery({ queryKey: ['cfdis', activeCompanyId],
            queryFn: () => apiClient.getCfdis(activeCompanyId), gcTime: 0 }),
          cfdi.tipoComprobante === 'P' ? apiClient.getVaultRows(activeCompanyId, [cfdi.id]) : undefined
        ]);
        if (request !== openRequest.current) return;
        if (current?.[0]?.repSustituto || current?.[0]?.polizaId) return setPreviewInvoiceCfdi(current[0]);
        related = all;
      } catch (error) {
        if (request !== openRequest.current) return;
        toast.error('No se pudieron comprobar las facturas relacionadas', toFriendlyErrorMessage(error));
        return;
      }
    }
    if (request !== openRequest.current) return;
    const latest = related.find(c => c.id === cfdi.id && c.companyId === activeCompanyId);
    if (latest?.repSustituto) return setPreviewInvoiceCfdi(latest);
    if ((addPilot || bankChoiceRequired(accounts)) && cfdi.tipoComprobante === 'P' && !cfdi.xmlRaw) {
      try {
        const xmlRaw = latest?.xmlRaw || await apiClient.getCfdiXml(cfdi.id);
        cfdi = { ...cfdi, xmlRaw };
      } catch {
        if (request === openRequest.current) toast.error('Falta el XML del REP', 'Verifica el comprobante en la Bóveda.');
        return;
      }
    }
    if (request !== openRequest.current) return;
    setContabilizarCfdi(cfdi);
    let defaults: { operationAccountCode: string; counterAccountCode: string };
    try {
      defaults = resolveDefaultAccountsForCfdi(cfdi, accounts, {
        pilot: addPilot, relatedIsPpd: cfdi.tipoComprobante === 'E' ? detectRelatedIsPpd(cfdi, related) : undefined
      });
    } catch {
      defaults = { operationAccountCode: '', counterAccountCode: '' };
    }
    setOperationAccountCode(defaults.operationAccountCode);
    setCounterAccountCode(defaults.counterAccountCode);
  };
  const handleCopyUuid = (uuid: string) => void copyUuid(uuid, uuid);
  const previewMovements = useMemo(
    () => buildContabilizarPreviewMovements(contabilizarCfdi, affectableAccounts, operationAccountCode, counterAccountCode, addPilot),
    [addPilot, contabilizarCfdi, operationAccountCode, counterAccountCode, affectableAccounts]
  );

  const isAnyBatchPending = batchContabilizarMutation.isPending || verifySatBatchMutation.isPending || isExportingZip || batchDeleteMutation.isPending;
  const consultaPago = consulta.controles(periodScope, setPeriodScope, () => {
    setSelectedCfdiIds(new Set());
    setConfirmDeleteCfdiId(null);
  }, isAnyBatchPending || isUploadingFiles || autoPolizaMutation.isPending || deleteCfdiMutation.isPending);
  useAddCfdiEscapeSelection({ selectedCount: selectedCfdiIds.size, isAnyBatchPending, clearSelection: () => setSelectedCfdiIds(new Set()) });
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
    addPilot, vaultIndex: vault.data, vaultWindow: vault.view,
    activeCompany, activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient, isWriteBlocked,
    xmlModalRef, contabilizarModalRef, simModalRef, fileInputRef,
    ...vault.filters, setPeriodScope: consultaPago.setPeriodScope, consultaPago,
    contabilizarCfdi, setContabilizarCfdi, xmlViewerCfdi, setXmlViewerCfdi, isSimulatorOpen, setIsSimulatorOpen,
    operationAccountCode, setOperationAccountCode, counterAccountCode, setCounterAccountCode,
    selectedCfdiIds, setSelectedCfdiIds, previewInvoiceCfdi, setPreviewInvoiceCfdi,
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, isExportingZip,
    copiedUuid, confirmDeleteCfdiId, setConfirmDeleteCfdiId,
    showSoapFielPanel, setShowSoapFielPanel,
    cfdis, accounts, affectableAccounts, pendingCfdis, isLoading, isError, error, refetch,
    verifyingCfdiId: verifySatMutation.isPending ? verifySatMutation.variables ?? null : null,
    uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation, batchContabilizarMutation, batchDeleteMutation,
    verifySatMutation, verifySatBatchMutation, satBatchAlert, dismissSatBatchAlert,
    batchPartialAlert: uploadPartialAlert ?? batchPartialAlert,
    dismissBatchPartialAlert: () => { setUploadPartialAlert(null); dismissBatchPartialAlert(); },
    processXmlFiles, handleFileUpload, handleDrop, openContabilizarModal,
    openXmlViewer: (cfdi: CfdiDocument) => setXmlViewerCfdi(cfdi),
    handleCopyUuid,
    handleDownloadSelectedXml: () => { if (xmlViewerCfdi) void downloadCfdiXmlFile(xmlViewerCfdi, toast); },
    previewMovements, toggleSelectAll, toggleSelectOne,
    handleExportCsv, handleExportZipSelected, handleSimulateSubmit, onSoapDownloadSuccess, batchProgress,
    batchGroupingMode, setBatchGroupingMode, batchSegmentId, setBatchSegmentId, businessSegments
  };
}
