import { useEffect, useRef } from 'react';
import { useTable } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { AccountWithBalance } from '../../shared/types';
import { catalogoTableFeatures, useCatalogoColumns } from './useCatalogoColumns';
import { ArbolDeCuentas } from './ArbolDeCuentas';

export interface CatalogoTableProps {
  filteredAccounts: AccountWithBalance[];
  totalAccountsCount?: number;
  isLoading: boolean;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  deletingAccountId?: string | null;
  copiedCode?: string | null;
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  collapsedCodes: Record<string, boolean>;
  onToggleNodeCollapse: (code: string) => void;
  onOpenLedger: (id: string) => void;
  onOpenCreateSubaccount: (acc: AccountWithBalance) => void;
  onOpenEditModal: (acc: AccountWithBalance) => void;
  onOpenCreateModal?: () => void;
  onTriggerImport?: () => void;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  onConfirmDelete: (id: string) => void;
  onCopyCode: (code: string) => void;
  onResetFilters?: () => void;
}

export function useArbolDeCuentas({
  filteredAccounts,
  totalAccountsCount,
  isLoading,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  deletingAccountId = null,
  copiedCode = null,
  selectedAccountId,
  onSelectAccount,
  collapsedCodes,
  onToggleNodeCollapse,
  onOpenLedger,
  onOpenCreateSubaccount,
  onOpenEditModal,
  onOpenCreateModal,
  onTriggerImport,
  confirmDeleteId,
  setConfirmDeleteId,
  onConfirmDelete,
  onCopyCode,
  onResetFilters
}: CatalogoTableProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const prevSelectedIdRef = useRef<string | null>(null);

  const columns = useCatalogoColumns({
    collapsedCodes,
    isPeriodLocked,
    isReadOnlyClient,
    deletingAccountId,
    copiedCode,
    onToggleNodeCollapse,
    onSelectAccount,
    onOpenLedger,
    onCopyCode,
    onOpenCreateSubaccount,
    onOpenEditModal,
    confirmDeleteId,
    setConfirmDeleteId,
    onConfirmDelete
  });

  const table = useTable({
    features: catalogoTableFeatures,
    data: filteredAccounts,
    columns
  });

  const rows = table.getRowModel().rows;

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () =>
      wrapperRef.current?.querySelector<HTMLDivElement>('[role="region"]') ?? null,
    estimateSize: () => 36,
    overscan: 10
  });

  useEffect(() => {
    if (!selectedAccountId || prevSelectedIdRef.current === selectedAccountId) {
      prevSelectedIdRef.current = selectedAccountId;
      return;
    }
    prevSelectedIdRef.current = selectedAccountId;
    const index = rows.findIndex((r) => r.original.id === selectedAccountId);
    if (index !== -1) {
      rowVirtualizer.scrollToIndex(index, { align: 'auto' });
      const active = document.activeElement;
      if (active?.closest('[role="alertdialog"]')) return;
      if (active === document.body || active?.closest('[data-catalogo-table]')) {
        requestAnimationFrame(() => {
          if (document.activeElement?.closest('[role="alertdialog"]')) return;
          document.getElementById(`acc-row-${selectedAccountId}`)?.focus({ preventScroll: true });
        });
      }
    }
  }, [selectedAccountId, rows, rowVirtualizer]);

  useEffect(() => {
    const tableEl = wrapperRef.current?.querySelector('table');
    if (tableEl) {
      tableEl.setAttribute('role', 'treegrid');
    }
  }, [isLoading, rows.length]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();
  const paddingTop = virtualRows.length > 0 ? (virtualRows[0]?.start ?? 0) : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? totalSize - (virtualRows[virtualRows.length - 1]?.end ?? 0)
      : 0;

  const isCatalogEmpty = totalAccountsCount === 0;
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  return {
    isLoading, selectedAccountId, onSelectAccount, collapsedCodes, onOpenCreateModal,
    onTriggerImport, onResetFilters, wrapperRef, columns, table, rows, virtualRows,
    paddingTop, paddingBottom, isCatalogEmpty, isWriteBlocked
  };
}

export function CatalogoTable(props: CatalogoTableProps) {
  const estado = useArbolDeCuentas(props);
  return <ArbolDeCuentas {...estado} />;
}
