import { useEffect, useRef } from 'react';
import { useTable } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { AccountWithBalance } from '../../shared/types';
import { catalogoTableFeatures, useCatalogoColumns, type UseCatalogoColumnsProps } from './useCatalogoColumns';
import { ArbolDeCuentas } from './ArbolDeCuentas';

export interface CatalogoTableProps extends UseCatalogoColumnsProps {
  filteredAccounts: AccountWithBalance[];
  totalAccountsCount?: number;
  isLoading: boolean;
  selectedAccountId: string | null;
  onOpenCreateModal?: () => void;
  onTriggerImport?: () => void;
  onResetFilters?: () => void;
}

export function useArbolDeCuentas(props: CatalogoTableProps) {
  const {
    filteredAccounts, totalAccountsCount, isLoading, isPeriodLocked = false, isReadOnlyClient = false,
    selectedAccountId, onSelectAccount, collapsedCodes, onOpenCreateModal, onTriggerImport, onResetFilters
  } = props;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const prevSelectedIdRef = useRef<string | null>(null);
  const columns = useCatalogoColumns(props);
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
