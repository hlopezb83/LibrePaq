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
    selectedIndex, activeCompanyId: _activeCompanyId, currentPeriod: _currentPeriod, level: _level,
    setCollapsedCodes: _setCollapsedCodes, ...catalogo
  } = manager;
  const {
    isWriteBlocked, dialogRef, setGlobalFilter, setSelectedType, setQuickFilter, setLevelFilter,
    collapsedCodes, selectedAccountId, setSelectedAccountId, filteredAccounts, openCreateModal,
    openEditModal, openCreateSubaccountModal
  } = catalogo;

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
    ...catalogo, typeFilters, resetFilters
  };
}

export function CatalogoCuentasView() {
  const estado = useVistaCatalogo();
  return <CatalogoPrincipal {...estado} />;
}
