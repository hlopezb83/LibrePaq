import { AlertTriangle } from 'lucide-react';
import { FiltrosVisibles } from './FiltrosVisibles';

export type QuickFilterType =
  | 'ALL'
  | 'AFFECTABLE'
  | 'ACTIVE_BALANCE'
  | 'WITH_MOVEMENTS'
  | 'RED_BALANCES';

export interface CatalogoFilterBarProps {
  globalFilter: string;
  setGlobalFilter: (q: string) => void;
  expandAllNodes: () => void;
  collapseToMayor: () => void;
  levelFilter: 'ALL' | 'AFFECTABLE' | 'MAYOR';
  setLevelFilter: (lv: 'ALL' | 'AFFECTABLE' | 'MAYOR') => void;
  filteredCount: number;
  totalCount: number;
  selectedType: string;
  setSelectedType: (type: string) => void;
  typeFilters: Array<{ id: string; label: string }>;
  quickFilter: QuickFilterType;
  setQuickFilter: (qf: QuickFilterType) => void;
  quickFilterCounts: {
    ALL: number;
    AFFECTABLE: number;
    ACTIVE_BALANCE: number;
    WITH_MOVEMENTS: number;
    RED_BALANCES: number;
  };
  filteredSummaryTotals: {
    countAffectable: number;
    cargos: number;
    abonos: number;
  };
  onResetFilters?: () => void;
}

export function useFiltrosVisibles({
  globalFilter,
  setGlobalFilter,
  expandAllNodes,
  collapseToMayor,
  levelFilter,
  setLevelFilter,
  filteredCount,
  totalCount,
  selectedType,
  setSelectedType,
  typeFilters,
  quickFilter,
  setQuickFilter,
  quickFilterCounts,
  filteredSummaryTotals,
  onResetFilters
}: CatalogoFilterBarProps) {
  const hasActiveFilters =
    Boolean(globalFilter.trim()) ||
    selectedType !== 'ALL' ||
    quickFilter !== 'ALL' ||
    levelFilter !== 'ALL';
  const hasFlatFilterActive =
    Boolean(globalFilter.trim()) || quickFilter !== 'ALL' || levelFilter !== 'ALL';
  const quickFilterPills = [
    { id: 'ALL' as QuickFilterType, label: 'Todas', count: quickFilterCounts.ALL },
    { id: 'AFFECTABLE' as QuickFilterType, label: 'Solo Afectables', count: quickFilterCounts.AFFECTABLE },
    { id: 'ACTIVE_BALANCE' as QuickFilterType, label: 'Con Saldo Activo', count: quickFilterCounts.ACTIVE_BALANCE },
    {
      id: 'WITH_MOVEMENTS' as QuickFilterType,
      label: 'Con Movimientos del Periodo',
      count: quickFilterCounts.WITH_MOVEMENTS
    },
    {
      id: 'RED_BALANCES' as QuickFilterType,
      label: 'Saldos Rojos / Invertidos',
      count: quickFilterCounts.RED_BALANCES,
      icon:
        quickFilterCounts.RED_BALANCES > 0 ? (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
        ) : undefined
    }
  ];

  return {
    globalFilter, setGlobalFilter, expandAllNodes, collapseToMayor, levelFilter,
    setLevelFilter, filteredCount, totalCount, selectedType, setSelectedType, typeFilters,
    quickFilter, setQuickFilter, filteredSummaryTotals, onResetFilters, hasActiveFilters,
    hasFlatFilterActive, quickFilterPills
  };
}

export function CatalogoFilterBar(props: CatalogoFilterBarProps) {
  const estado = useFiltrosVisibles(props);
  return <FiltrosVisibles {...estado} />;
}
