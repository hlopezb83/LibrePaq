import { useEffect, useRef, useState } from 'react';
import { type TabBarItem } from '../../components/ui';
import type { Poliza, PolizaType } from '../../shared/types';
import { type PolizaPeriodScope } from './filterPolizas';
import { FiltrosListado } from './FiltrosListado';

export interface PolizasFilterBarProps {
  busy?: boolean; unavailable?: boolean;
  currentYear?: number;
  currentPeriod?: number;
  summary?: import('../../shared/journal-query').JournalIndex;
  polizas: Poliza[];
  filteredPolizas: Poliza[];
  filterTipo: 'ALL' | PolizaType;
  setFilterTipo: (t: 'ALL' | PolizaType) => void;
  originFilter: 'ALL' | 'WITH_CFDI' | 'MANUAL';
  setOriginFilter: (o: 'ALL' | 'WITH_CFDI' | 'MANUAL') => void;
  searchQuery: string;
  setSearchQuery: (s: string) => void;
  periodScope?: PolizaPeriodScope;
  setPeriodScope?: (s: PolizaPeriodScope) => void;
  periodFrom?: number;
  setPeriodFrom?: (p: number) => void;
  periodTo?: number;
  setPeriodTo?: (p: number) => void;
  minAmount?: string;
  setMinAmount?: (v: string) => void;
  maxAmount?: string;
  setMaxAmount?: (v: string) => void;
  hasAdvancedFilters?: boolean;
  onClearFilters?: () => void;
  compactMode: boolean;
  setCompactMode: (updater: (prev: boolean) => boolean) => void;
  filteredTotals: { cargos: number; abonos: number };
  isPeriodLocked: boolean;
  isPeriod13Locked?: boolean;
  isReadOnlyClient?: boolean;
  hasPolizasToExport?: boolean;
  onNewPoliza: () => void;
  onOpenTemplatesModal?: () => void;
  onOpenImportModal?: () => void;
  onOpenAsambleaModal?: () => void;
  onOpenPedimentoModal?: () => void;
  onExportCsv: () => void;
  onPrintPdf?: () => void;
  onCloseYear: () => void | Promise<unknown>;
  isCloseYearPending: boolean;
}

export function useFiltrosListado({
  busy, unavailable,
  currentYear,
  currentPeriod,
  polizas, summary,
  filteredPolizas,
  filterTipo,
  setFilterTipo,
  originFilter,
  setOriginFilter,
  searchQuery,
  setSearchQuery,
  periodScope = 'CURRENT',
  setPeriodScope,
  periodFrom = 1,
  setPeriodFrom,
  periodTo = 12,
  setPeriodTo,
  minAmount = '',
  setMinAmount,
  maxAmount = '',
  setMaxAmount,
  hasAdvancedFilters = false,
  onClearFilters,
  compactMode,
  setCompactMode,
  filteredTotals,
  isPeriodLocked,
  isPeriod13Locked = false,
  isReadOnlyClient = false,
  hasPolizasToExport = true,
  onNewPoliza,
  onOpenTemplatesModal,
  onOpenImportModal,
  onOpenAsambleaModal,
  onOpenPedimentoModal,
  onExportCsv,
  onPrintPdf,
  onCloseYear,
  isCloseYearPending
}: PolizasFilterBarProps) {
  const hasMountedCompactRef = useRef(false);
  const [compactStatusMessage, setCompactStatusMessage] = useState('');
  useEffect(() => {
    if (!hasMountedCompactRef.current) {
      hasMountedCompactRef.current = true;
      return;
    }
    setCompactStatusMessage(
      compactMode
        ? 'Vista compacta activada: partidas contraídas.'
        : 'Vista detallada activada: todas las partidas visibles.'
    );
  }, [compactMode]);

  const tipoTabs: TabBarItem<'ALL' | PolizaType>[] = [
    { id: 'ALL', label: 'Todas', count: summary?.total ?? polizas.length },
    { id: 'INGRESO', label: 'Ingresos', count: summary ? (summary.types.INGRESO ?? 0) : polizas.filter((p) => p.tipo === 'INGRESO').length },
    { id: 'EGRESO', label: 'Egresos', count: summary ? (summary.types.EGRESO ?? 0) : polizas.filter((p) => p.tipo === 'EGRESO').length },
    { id: 'DIARIO', label: 'Diario', count: summary ? (summary.types.DIARIO ?? 0) : polizas.filter((p) => p.tipo === 'DIARIO').length },
    { id: 'ORDEN', label: 'Orden', count: summary ? (summary.types.ORDEN ?? 0) : polizas.filter((p) => p.tipo === 'ORDEN').length }
  ];

  const hasAnyFilter =
    hasAdvancedFilters || filterTipo !== 'ALL' || originFilter !== 'ALL' || searchQuery.trim() !== '';

  return {
    busy, unavailable, currentYear, currentPeriod, polizas, summary, filteredPolizas, filterTipo, setFilterTipo,
    originFilter, setOriginFilter, searchQuery, setSearchQuery, periodScope, setPeriodScope,
    periodFrom, setPeriodFrom, periodTo, setPeriodTo, minAmount, setMinAmount, maxAmount,
    setMaxAmount, onClearFilters, compactMode, setCompactMode, filteredTotals, isPeriodLocked,
    isPeriod13Locked, isReadOnlyClient, hasPolizasToExport, onNewPoliza, onOpenTemplatesModal,
    onOpenImportModal, onOpenAsambleaModal, onOpenPedimentoModal, onExportCsv, onPrintPdf,
    onCloseYear, isCloseYearPending, compactStatusMessage, tipoTabs, hasAnyFilter
  };
}

export function PolizasFilterBar(props: PolizasFilterBarProps) {
  const estado = useFiltrosListado(props);
  return <FiltrosListado {...estado} />;
}
