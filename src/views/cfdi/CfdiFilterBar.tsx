import { useState } from 'react';
import { type CfdiFormaPagoFilter, type CfdiMetodoFilter, type CfdiStatusSatFilter, type CfdiTabFilter, type CfdiTipoFilter } from '../../lib/services/cfdi-filter';
import { FiltrosCfdi } from './FiltrosCfdi';

export interface CfdiFilterBarProps {
  periodScope: 'CURRENT' | 'ALL';
  setPeriodScope: (scope: 'CURRENT' | 'ALL') => void;
  currentPeriod: number;
  currentYear: number;
  countInCurrentPeriod: number;
  totalCfdisCount: number;
  allYearCount?: number;
  tab: CfdiTabFilter;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  tipoFilter: CfdiTipoFilter;
  setTipoFilter: (tf: CfdiTipoFilter) => void;
  metodoFilter?: CfdiMetodoFilter;
  setMetodoFilter?: (mf: CfdiMetodoFilter) => void;
  statusSatFilter?: CfdiStatusSatFilter;
  setStatusSatFilter?: (sf: CfdiStatusSatFilter) => void;
  formaPagoFilter?: CfdiFormaPagoFilter;
  setFormaPagoFilter?: (fp: CfdiFormaPagoFilter) => void;
  filteredCount: number;
  onResetFilters?: () => void;
}

export function useFiltrosCfdi({
  periodScope,
  setPeriodScope,
  currentPeriod,
  currentYear,
  countInCurrentPeriod,
  totalCfdisCount,
  allYearCount,
  tab,
  searchQuery,
  setSearchQuery,
  tipoFilter,
  setTipoFilter,
  metodoFilter = 'ALL',
  setMetodoFilter,
  statusSatFilter = 'ALL',
  setStatusSatFilter,
  formaPagoFilter = 'ALL',
  setFormaPagoFilter,
  filteredCount,
  onResetFilters
}: CfdiFilterBarProps) {
  const [showMobileAdvanced, setShowMobileAdvanced] = useState(false);

  const secondaryActiveCount = [
    tipoFilter !== 'ALL',
    metodoFilter !== 'ALL',
    statusSatFilter !== 'ALL',
    formaPagoFilter !== 'ALL'
  ].filter(Boolean).length;

  const activeFilterCount =
    secondaryActiveCount + (tab !== 'ALL' ? 1 : 0) + (searchQuery.trim().length > 0 ? 1 : 0);

  return {
    periodScope, setPeriodScope, currentPeriod, currentYear, countInCurrentPeriod,
    totalCfdisCount, allYearCount, searchQuery, setSearchQuery, tipoFilter, setTipoFilter,
    metodoFilter, setMetodoFilter, statusSatFilter, setStatusSatFilter, formaPagoFilter,
    setFormaPagoFilter, filteredCount, onResetFilters, showMobileAdvanced,
    setShowMobileAdvanced, secondaryActiveCount, activeFilterCount
  };
}

export function CfdiFilterBar(props: CfdiFilterBarProps) {
  const estado = useFiltrosCfdi(props);
  return <FiltrosCfdi {...estado} />;
}
