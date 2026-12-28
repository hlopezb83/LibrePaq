import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalCompany } from '../context/CompanyContext';
import { checkReviewMode, reviewAccess } from '../lib/bank-review';
import { showBridge } from '../lib/librecarga/configuracion';
import { useUIModal } from '../context/UIModalContext';
import { PARTNER_ALLOWED_FISCAL_TABS, type FiscalBancosTabId } from './fiscal-bancos/FiscalBancosTabBar';
import { useDiotBancosManager } from './fiscal-bancos/useDiotBancosManager';
import { VistaFiscal } from './VistaFiscal';

export function useVistaFiscal() {
  const { openLedger, openDeliverables } = useUIModal();
  const {
    activeCompanyId,
    localBank,
    currentYear,
    currentPeriod,
    addBankModalRef,
    csvInputRef,
    activeTab,
    setActiveTab,
    classifySupplierRequest,
    setClassifySupplierRequest,
    setSelectedBankId,
    copiedBatch,
    setCopiedBatch,
    bFecha,
    setBFecha,
    bRef,
    setBRef,
    bDesc,
    setBDesc,
    bTipo,
    setBTipo,
    bMonto,
    setBMonto,
    accounts,
    bankAccounts,
    effectiveBankId,
    reconData,
    isLoadingRecon,
    isErrorRecon,
    errorRecon,
    refetchRecon,
    diotData,
    isLoadingDiot,
    isErrorDiot,
    refetchDiot,
    isPeriodLocked,
    isPartnerPortal,
    isReadOnlyClient,
    autoMatchMutation,
    createPolizaFromBankMutation,
    unmatchBankLineMutation,
    addBankLineMutation,
    activeBankLineId,
    isCsvUploading,
    handleCsvFile,
    handleCsvUpload,
    handleDownloadDiotTxt,
    handleExportDiotCsv,
    reconFormula,
    handleAddBankLineSubmit
  } = useDiotBancosManager();

  const session = useOptionalCompany();
  const ready = !!session && !session.isLoading && !session.isRoleResolving && session.activeCompany?.id === activeCompanyId;
  const supportBank = ready && !!session.actorId && session.isReadOnlySupportMode && !session.isReadOnlyClient;
  const returnToReceipt = ready && showBridge(session.activeCompany, session.effectiveCompanyRole, session.isReadOnlySupportMode || isReadOnlyClient);
  const access = useQuery({
    queryKey: ['erp27-access', activeCompanyId, session?.actorId, session?.effectiveCompanyRole],
    queryFn: () => reviewAccess(activeCompanyId),
    enabled: checkReviewMode() && !!activeCompanyId && !!session?.actorId && !session.isRoleResolving &&
      activeTab === 'CONCILIACION' && !isPartnerPortal && !isReadOnlyClient,
    retry: false,
    gcTime: 0,
  });
  const permissions = access.isSuccess && !access.isFetching ? access.data : undefined;
  const [preview, showBankPreview] = useState('');
  const [isActiveTabDirty, setIsActiveTabDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<FiscalBancosTabId | null>(null);

  const safeActiveTab: FiscalBancosTabId =
    isPartnerPortal && !PARTNER_ALLOWED_FISCAL_TABS.has(activeTab) ? 'CXC_CXP' : activeTab;

  useEffect(() => {
    setIsActiveTabDirty(false);
    setPendingTab(null);
  }, [activeCompanyId, safeActiveTab]);

  const handleSelectTab = (nextTab: FiscalBancosTabId) => {
    if (isPartnerPortal && !PARTNER_ALLOWED_FISCAL_TABS.has(nextTab)) return;
    if (nextTab === safeActiveTab) return;
    if (isActiveTabDirty) {
      setPendingTab(nextTab);
      return;
    }
    setActiveTab(nextTab);
  };

  return {
    openLedger, openDeliverables, activeCompanyId, localBank, currentYear, currentPeriod,
    addBankModalRef, csvInputRef, setActiveTab, classifySupplierRequest,
    setClassifySupplierRequest, setSelectedBankId, copiedBatch, setCopiedBatch, bFecha,
    setBFecha, bRef, setBRef, bDesc, setBDesc, bTipo, setBTipo, bMonto, setBMonto, accounts,
    bankAccounts, effectiveBankId, reconData, isLoadingRecon, isErrorRecon, errorRecon,
    refetchRecon, diotData, isLoadingDiot, isErrorDiot, refetchDiot, isPeriodLocked,
    isPartnerPortal, isReadOnlyClient, autoMatchMutation, createPolizaFromBankMutation,
    unmatchBankLineMutation, addBankLineMutation, activeBankLineId, isCsvUploading,
    handleCsvFile, handleCsvUpload, handleDownloadDiotTxt, handleExportDiotCsv, reconFormula,
    handleAddBankLineSubmit, setIsActiveTabDirty, pendingTab, setPendingTab, safeActiveTab, preview, showBankPreview,
    verifyMode: checkReviewMode(), permissions, reviewActor: session?.actorId, accessError: access.isError,
    supportBank, returnToReceipt,
    handleSelectTab
  };
}

export function DiotBancosView() {
  const estado = useVistaFiscal();
  return <VistaFiscal {...estado} />;
}
