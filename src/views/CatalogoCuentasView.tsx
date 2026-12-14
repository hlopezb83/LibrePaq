import { useEffect, useState } from 'react';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { useUIModal } from '../context/UIModalContext';
import { useCatalogoKeyboardNavigation } from './catalogo/useCatalogoKeyboardNavigation';
import { useCatalogoManager } from './catalogo/useCatalogoManager';
import { CatalogoPrincipal } from './CatalogoPrincipal';

export function useVistaCatalogo() {
  const manager = useCatalogoManager();
  const [isReclassifyOpen, setIsReclassifyOpen] = useState(false);

  useEffect(() => {
    setIsReclassifyOpen(false);
  }, [manager.activeCompanyId]);
  const { globalLedgerAccountId, openLedger } = useUIModal();
  const { copiedKey: copiedCode, copy: copyAccountCode } = useCopyToClipboard<string>(1800);
  const {
    activeCompany,
    currentYear,
    isPeriodLocked,
    isJanLocked,
    isReadOnlyClient,
    isWriteBlocked,
    dialogRef,
    csvImportRef,
    accounts,
    isLoading,
    isError,
    error,
    refetch,
    parentAccounts,
    globalFilter,
    setGlobalFilter,
    selectedType,
    setSelectedType,
    quickFilter,
    setQuickFilter,
    quickFilterCounts,
    levelFilter,
    setLevelFilter,
    collapsedCodes,
    toggleNodeCollapse,
    collapseToMayor,
    expandAllNodes,
    selectedAccountId,
    setSelectedAccountId,
    selectedAccount,
    selectedIndex,
    filteredAccounts,
    filteredSummaryTotals,
    formError,
    confirmDeleteId,
    setConfirmDeleteId,
    deletingAccountId,
    isEditorOpen,
    editingAccountId,
    editingIsAffectable,
    isAffectable,
    setIsAffectable,
    code,
    setCode,
    name,
    setName,
    parentCode,
    setParentCode,
    satGroupCode,
    setSatGroupCode,
    type,
    setType,
    nature,
    setNature,
    setLevel,
    currency,
    setCurrency,
    initialBalanceRaw,
    setInitialBalanceRaw,
    suggestNextCodeForParent,
    openCreateModal,
    openEditModal,
    openCreateSubaccountModal,
    closeEditorModal,
    saveAccountMutation,
    deleteAccountMutation,
    handleExportCsv,
    handleImportAccountsCsv,
    csvPreview,
    setCsvPreview,
    isImportingCsv,
    handleConfirmImportCsv,
    canReplaceBaseCatalog,
    isCheckingEligibility,
    hasEligibilityError,
    bnBalanceField,
    handleChangeBnBalanceField,
    replaceBaseCatalog,
    handleChangeReplaceBaseCatalog
  } = manager;

  useCatalogoKeyboardNavigation({
    dialogRef,
    ledgerAccountId: globalLedgerAccountId,
    isPeriodLocked: isWriteBlocked,
    filteredAccounts,
    selectedAccountId,
    selectedIndex,
    collapsedCodes,
    setSelectedAccountId,
    setCollapsedCodes: manager.setCollapsedCodes,
    openCreateModal,
    openEditModal,
    openCreateSubaccountModal,
    onOpenLedger: openLedger
  });

  const typeFilters = [
    { id: 'ALL', label: 'Todas las Cuentas' },
    { id: 'ACTIVO', label: '100 Activo' },
    { id: 'PASIVO', label: '200 Pasivo' },
    { id: 'CAPITAL', label: '300 Capital' },
    { id: 'INGRESOS', label: '400 Ingresos' },
    { id: 'COSTOS', label: '500 Costos' },
    { id: 'GASTOS', label: '600 Gastos' },
    { id: 'ORDEN', label: '800 Orden' }
  ];

  const resetFilters = () => {
    setGlobalFilter('');
    setSelectedType('ALL');
    setQuickFilter('ALL');
    setLevelFilter('ALL');
  };

  return {
    manager, isReclassifyOpen, setIsReclassifyOpen, openLedger, copiedCode, copyAccountCode,
    activeCompany, currentYear, isPeriodLocked, isJanLocked, isReadOnlyClient, isWriteBlocked,
    dialogRef, csvImportRef, accounts, isLoading, isError, error, refetch, parentAccounts,
    globalFilter, setGlobalFilter, selectedType, setSelectedType, quickFilter, setQuickFilter,
    quickFilterCounts, levelFilter, setLevelFilter, collapsedCodes, toggleNodeCollapse,
    collapseToMayor, expandAllNodes, selectedAccountId, setSelectedAccountId, selectedAccount,
    filteredAccounts, filteredSummaryTotals, formError, confirmDeleteId, setConfirmDeleteId,
    deletingAccountId, isEditorOpen, editingAccountId, editingIsAffectable, isAffectable,
    setIsAffectable, code, setCode, name, setName, parentCode, setParentCode, satGroupCode,
    setSatGroupCode, type, setType, nature, setNature, setLevel, currency, setCurrency,
    initialBalanceRaw, setInitialBalanceRaw, suggestNextCodeForParent, openCreateModal,
    openEditModal, openCreateSubaccountModal, closeEditorModal, saveAccountMutation,
    deleteAccountMutation, handleExportCsv, handleImportAccountsCsv, csvPreview,
    setCsvPreview, isImportingCsv, handleConfirmImportCsv, canReplaceBaseCatalog,
    isCheckingEligibility, hasEligibilityError, bnBalanceField, handleChangeBnBalanceField,
    replaceBaseCatalog, handleChangeReplaceBaseCatalog, typeFilters, resetFilters
  };
}

export function CatalogoCuentasView() {
  const estado = useVistaCatalogo();
  return <CatalogoPrincipal {...estado} />;
}
