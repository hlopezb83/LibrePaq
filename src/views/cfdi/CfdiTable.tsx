import type { VaultWindow } from './useVaultBlocks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTable } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { sortCfdis, type CfdiSortDir, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import type { CfdiTabFilter } from '../../lib/services/cfdi-filter';
import { cfdiTableFeatures, useCfdiColumns, type UseCfdiColumnsProps } from './useCfdiColumns';
import { TablaCfdiContenido } from './TablaCfdiContenido';

export interface CfdiTableProps extends UseCfdiColumnsProps {
  vaultWindow?: VaultWindow;
  isLoading: boolean;
  totalPeriodCfdisCount?: number;
  filteredTotals: {
    subtotal: number;
    iva: number;
    retenciones: number;
    total: number;
  };
  hasActiveFilters?: boolean;
  hasSecondaryFilters?: boolean;
  tab?: CfdiTabFilter;
  periodScope?: 'CURRENT' | 'ALL';
  currentYear?: number;
  countInCurrentYear?: number;
  onViewAllYear?: () => void;
  onResetFilters?: () => void;
  onOpenSatDownload?: () => void;
  onUploadXmlClick?: () => void;
}

export function useTablaCfdi(props: CfdiTableProps) {
  const { filteredCfdis, isLoading, filteredTotals, ...columnProps } = props;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const [localSortField, setLocalSortField] = useState<CfdiSortField | null>(null);
  const [localSortDir, setLocalSortDir] = useState<CfdiSortDir>('desc');

  const sortField = props.onToggleSort ? (props.sortField ?? null) : localSortField;
  const sortDir = props.onToggleSort ? (props.sortDir ?? 'desc') : localSortDir;
  const hasSecondaryFilters = props.hasSecondaryFilters ?? false;

  const handleToggleSort = (field: CfdiSortField) => {
    if (props.onToggleSort) {
      props.onToggleSort(field);
      return;
    }
    if (localSortField !== field) {
      setLocalSortField(field);
      setLocalSortDir('desc');
      return;
    }
    if (localSortDir === 'desc') {
      setLocalSortDir('asc');
    } else {
      setLocalSortField(null);
    }
  };

  const { vaultWindow } = props;
  const remote = Boolean(vaultWindow);
  const sortedCfdis = useMemo(
    () => remote ? filteredCfdis : sortCfdis(filteredCfdis, sortField, sortDir),
    [filteredCfdis, sortField, sortDir, remote]
  );

  const columns = useCfdiColumns({
    filteredCfdis: sortedCfdis,
    ...columnProps,
    selectionCount: vaultWindow?.count,
    sortField,
    sortDir,
    onToggleSort: handleToggleSort
  });

  const table = useTable({
    features: cfdiTableFeatures,
    data: sortedCfdis,
    columns
  });

  const rows = table.getRowModel().rows;

  const rowVirtualizer = useVirtualizer({
    count: vaultWindow?.count ?? rows.length,
    getScrollElement: () =>
      wrapperRef.current?.querySelector<HTMLDivElement>('[role="region"]') ?? null,
    estimateSize: () => 72,
    overscan: 10
  });

  const virtualRows = rowVirtualizer.getVirtualItems();
  const center = virtualRows[Math.floor(virtualRows.length / 2)]?.index;
  useEffect(() => {
    if (center !== undefined) vaultWindow?.locate(center);
  }, [center, vaultWindow]);
  const rowsById = useMemo(() => new Map(rows.map(row => [row.original.id, row])), [rows]);
  const totalSize = rowVirtualizer.getTotalSize();
  const paddingTop = virtualRows.length > 0 ? (virtualRows[0]?.start ?? 0) : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? totalSize - (virtualRows[virtualRows.length - 1]?.end ?? 0)
      : 0;

  return {
    props, filteredCfdis, isLoading, filteredTotals, wrapperRef, sortField, sortDir,
    hasSecondaryFilters, columns, table, rows, rowVirtualizer, virtualRows, paddingTop,
    paddingBottom, rowsById
  };
}

export function CfdiTable(props: CfdiTableProps) {
  const estado = useTablaCfdi(props);
  return <TablaCfdiContenido {...estado} />;
}
