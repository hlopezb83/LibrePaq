import { useEffect, useState } from 'react';
import { useUIModal } from '../context/UIModalContext';
import { PARTNER_ALLOWED_FISCAL_TABS, type FiscalBancosTabId } from './fiscal-bancos/FiscalBancosTabBar';
import { useDiotBancosManager } from './fiscal-bancos/useDiotBancosManager';
import { VistaFiscal } from './VistaFiscal';

export function useVistaFiscal() {
  const { openLedger, openDeliverables } = useUIModal();
  const {
    activeCompanyId,
    currentYear,
    currentPeriod,
    addBankModalRef,
    csvInputRef,
    toast,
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

  const [isActiveTabDirty, setIsActiveTabDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<FiscalBancosTabId | null>(null);

  const safeActiveTab: FiscalBancosTabId =
    isPartnerPortal && !PARTNER_ALLOWED_FISCAL_TABS.has(activeTab) ? 'CXC_CXP' : activeTab;

  useEffect(() => {
    setIsActiveTabDirty(false);
    setPendingTab(null);
  }, [activeCompanyId, safeActiveTab]);

  const handleFeedback = (msg: string, type: 'success' | 'error' = 'success') => {
    if (type === 'error') toast.error(msg);
    else toast.success(msg);
  };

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
    openLedger, openDeliverables, activeCompanyId, currentYear, currentPeriod,
    addBankModalRef, csvInputRef, setActiveTab, classifySupplierRequest,
    setClassifySupplierRequest, setSelectedBankId, copiedBatch, setCopiedBatch, bFecha,
    setBFecha, bRef, setBRef, bDesc, setBDesc, bTipo, setBTipo, bMonto, setBMonto, accounts,
    bankAccounts, effectiveBankId, reconData, isLoadingRecon, isErrorRecon, errorRecon,
    refetchRecon, diotData, isLoadingDiot, isErrorDiot, refetchDiot, isPeriodLocked,
    isPartnerPortal, isReadOnlyClient, autoMatchMutation, createPolizaFromBankMutation,
    unmatchBankLineMutation, addBankLineMutation, activeBankLineId, isCsvUploading,
    handleCsvFile, handleCsvUpload, handleDownloadDiotTxt, handleExportDiotCsv, reconFormula,
    handleAddBankLineSubmit, setIsActiveTabDirty, pendingTab, setPendingTab, safeActiveTab,
    handleFeedback, handleSelectTab
  };
}

export function DiotBancosView() {
  const estado = useVistaFiscal();
  return <VistaFiscal {...estado} />;
}
