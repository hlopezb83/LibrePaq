import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTable, type SortingState } from '@tanstack/react-table';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { apiClient } from '../../lib/api-client';
import type { CancelledCfdiWithLivePoliza } from '../../shared/engine/three-way-tieout.helpers';
import type { AccountWithBalance, Company } from '../../shared/types';
import { exportBalanzaXlsx } from './balanzaExcelExport';
import { exportBalanzaCsvOnly, type BalanzaExportFilterOptions } from './reportesCsvExport';
import { balanzaTableFeatures, useBalanzaColumns } from './useBalanzaColumns';
import { type BalanzaLevelScope } from './BalanzaToolbar';
import { useTotalesBalanza } from './useTotalesBalanza';
import { ContenidoBalanza } from './ContenidoBalanza';

interface BalanzaTabProps {
  trialBalance: AccountWithBalance[];
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  onSelectAccount: (accountId: string) => void;
  cancelledCfdisWithPoliza?: ReadonlyArray<CancelledCfdiWithLivePoliza>;
  onFilterOptionsChange?: (opts: BalanzaExportFilterOptions) => void;
}

export function useBalanza({
  trialBalance, company, ejercicio, periodo, mesNombre, onSelectAccount, cancelledCfdisWithPoliza = [], onFilterOptionsChange
}: BalanzaTabProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const [levelScope, setLevelScope] = useState<BalanzaLevelScope>('ALL');
  const [hideZeroBalances, setHideZeroBalances] = useState(false);
  const [balanzaSearch, setBalanzaSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');

  useEffect(() => {
    setBalanzaSearch('');
    setSorting([]);
    setSelectedSegmentId('');
  }, [company.id]);

  useEffect(() => {
    onFilterOptionsChange?.({ levelScope, omitZeroAccounts: hideZeroBalances });
  }, [levelScope, hideZeroBalances, onFilterOptionsChange]);

  const effectivePeriod = periodo ?? company.currentPeriod ?? 1;

  const { data: segments = [] } = useQuery({
    queryKey: ['business-segments', company.id],
    queryFn: () => apiClient.listBusinessSegments(company.id),
    enabled: Boolean(company.id)
  });

  const {
    data: segmentReports,
    isLoading: isLoadingSegment,
    isError: isSegmentError,
    error: segmentError
  } = useQuery({
    queryKey: ['reports', company.id, ejercicio, effectivePeriod, selectedSegmentId],
    queryFn: () => apiClient.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId),
    enabled: Boolean(company.id && selectedSegmentId)
  });

  const activeTrialBalance = selectedSegmentId && segmentReports ? segmentReports.trialBalance : trialBalance;

  const { zeroCount, trialDiff, isTrialBalanced, balanzaRows, filteredBalanzaTotals, rootRowsCount } =
    useTotalesBalanza(activeTrialBalance, levelScope, hideZeroBalances, balanzaSearch);

  const columns = useBalanzaColumns(onSelectAccount);
  const table = useTable({ features: balanzaTableFeatures, data: balanzaRows, columns, state: { sorting }, onSortingChange: setSorting });

  const parentRef = useRef<HTMLDivElement>(null);
  const rows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => parentRef.current, estimateSize: () => 40, overscan: 10 });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualItems.length > 0 ? (virtualItems[0]?.start ?? 0) : 0;
  const paddingBottom = virtualItems.length > 0 ? rowVirtualizer.getTotalSize() - (virtualItems[virtualItems.length - 1]?.end ?? 0) : 0;

  const handleClearFilters = () => {
    setLevelScope('ALL');
    setHideZeroBalances(false);
    setBalanzaSearch('');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || active?.isContentEditable) return;
      if ((e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey) || (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f')) {
        const input = document.getElementById('balanza-search-input') as HTMLInputElement | null;
        if (input) { e.preventDefault(); input.focus(); input.select(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const exportOpts = { levelScope, omitZeroAccounts: hideZeroBalances };

  const handleExportCsv = () => {
    toast.success(exportBalanzaCsvOnly({ company, ejercicio, periodo: effectivePeriod, trialBalance: activeTrialBalance, balanzaOptions: exportOpts }));
  };

  const handleExportXlsx = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const count = await exportBalanzaXlsx({ company, ejercicio, periodo: effectivePeriod, mesNombre, trialBalance: activeTrialBalance, options: exportOpts });
      toast.success(`Balanza exportada a Excel (${count} cuentas)`);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar la balanza a Excel.'));
    } finally {
      setIsExporting(false);
    }
  };

  return {
    company, ejercicio, mesNombre, cancelledCfdisWithPoliza, navigate, levelScope,
    setLevelScope, hideZeroBalances, setHideZeroBalances, balanzaSearch, setBalanzaSearch,
    isExporting, selectedSegmentId, setSelectedSegmentId, segments, isLoadingSegment,
    isSegmentError, segmentError, activeTrialBalance, zeroCount, trialDiff, isTrialBalanced,
    filteredBalanzaTotals, rootRowsCount, table, parentRef, rows, rowVirtualizer,
    virtualItems, paddingTop, paddingBottom, handleClearFilters, handleExportCsv,
    handleExportXlsx
  };
}

export function BalanzaTab(props: BalanzaTabProps) {
  const estado = useBalanza(props);
  return <ContenidoBalanza {...estado} />;
}
