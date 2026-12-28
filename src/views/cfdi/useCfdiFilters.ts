import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CfdiDocument } from '../../shared/types';
import { sortCfdis, type CfdiSortDir, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import {
  computeCfdiTotals,
  filterCfdis,
  getCfdiEffectivePeriodDate,
  isCfdiPendingForPoliza,
  type CfdiFormaPagoFilter,
  type CfdiMetodoFilter,
  type CfdiStatusSatFilter,
  type CfdiTabFilter,
  type CfdiTipoFilter
} from '../../lib/services/cfdi-filter';

/**
 * Estado y selectores memoizados para filtrado de comprobantes CFDI en la Bóveda ADD.
 */
export function useCfdiFilters(
  cfdis: CfdiDocument[],
  currentPeriodPrefix: string,
  activeCompanyId?: string
) {
  const [tab, setTab] = useState<CfdiTabFilter>('ALL');
  const [tipoFilter, setTipoFilter] = useState<CfdiTipoFilter>('ALL');
  const [metodoFilter, setMetodoFilter] = useState<CfdiMetodoFilter>('ALL');
  const [statusSatFilter, setStatusSatFilter] = useState<CfdiStatusSatFilter>('ALL');
  const [formaPagoFilter, setFormaPagoFilter] = useState<CfdiFormaPagoFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [periodScope, setPeriodScope] = useState<'CURRENT' | 'ALL'>('CURRENT');
  const [sortField, setSortField] = useState<CfdiSortField | null>(null);
  const [sortDir, setSortDir] = useState<CfdiSortDir>('desc');

  const hasSecondaryFilters = tipoFilter !== 'ALL' || metodoFilter !== 'ALL' ||
    statusSatFilter !== 'ALL' || formaPagoFilter !== 'ALL' || searchQuery.trim().length > 0;
  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setTab('ALL');
    setTipoFilter('ALL');
    setStatusSatFilter('ALL');
    setMetodoFilter('ALL');
    setFormaPagoFilter('ALL');
  }, []);

  const resolvedCompanyKey = activeCompanyId ?? (cfdis[0]?.companyId || undefined);
  const prevCompanyIdRef = useRef<string | undefined>(resolvedCompanyKey);
  useEffect(() => {
    if (resolvedCompanyKey === undefined) return;
    if (prevCompanyIdRef.current !== undefined && prevCompanyIdRef.current !== resolvedCompanyKey) {
      resetFilters();
    }
    prevCompanyIdRef.current = resolvedCompanyKey;
  }, [resolvedCompanyKey, resetFilters]);

  const toggleSort = useCallback(
    (field: CfdiSortField) => {
      if (sortField !== field) {
        setSortField(field);
        setSortDir('desc');
        return;
      }
      if (sortDir === 'desc') {
        setSortDir('asc');
      } else {
        setSortField(null);
      }
    },
    [sortField, sortDir]
  );

  const currentYearPrefix = currentPeriodPrefix.slice(0, 4);

  const countInCurrentPeriod = useMemo(
    () => cfdis.filter((c) => getCfdiEffectivePeriodDate(c).startsWith(currentPeriodPrefix)).length,
    [cfdis, currentPeriodPrefix]
  );

  const countInCurrentYear = useMemo(
    () =>
      currentYearPrefix
        ? cfdis.filter((c) => getCfdiEffectivePeriodDate(c).startsWith(currentYearPrefix)).length
        : cfdis.length,
    [cfdis, currentYearPrefix]
  );

  const scopedCfdis = useMemo(() => {
    if (periodScope === 'CURRENT') {
      return cfdis.filter((c) => getCfdiEffectivePeriodDate(c).startsWith(currentPeriodPrefix));
    }
    return currentYearPrefix
      ? cfdis.filter((c) => getCfdiEffectivePeriodDate(c).startsWith(currentYearPrefix))
      : cfdis;
  }, [cfdis, periodScope, currentPeriodPrefix, currentYearPrefix]);

  const pendingCfdis = useMemo(
    () => scopedCfdis.filter(isCfdiPendingForPoliza),
    [scopedCfdis]
  );
  const emitidosCount = useMemo(
    () => scopedCfdis.filter((c) => c.direction === 'EMITIDO').length,
    [scopedCfdis]
  );
  const recibidosCount = useMemo(
    () => scopedCfdis.filter((c) => c.direction === 'RECIBIDO').length,
    [scopedCfdis]
  );

  const filteredCfdis = useMemo(
    () =>
      filterCfdis(
        cfdis,
        tab,
        tipoFilter,
        searchQuery,
        periodScope,
        currentPeriodPrefix,
        metodoFilter,
        statusSatFilter,
        formaPagoFilter
      ),
    [
      cfdis,
      tab,
      tipoFilter,
      searchQuery,
      periodScope,
      currentPeriodPrefix,
      metodoFilter,
      statusSatFilter,
      formaPagoFilter
    ]
  );

  const filteredTotals = useMemo(() => computeCfdiTotals(filteredCfdis), [filteredCfdis]);
  const sortedCfdis = useMemo(
    () => sortCfdis(filteredCfdis, sortField, sortDir),
    [filteredCfdis, sortField, sortDir]
  );

  return {
    pendingCfdis,
    filters: {
      hasSecondaryFilters,
      hasActiveFilters: tab !== 'ALL' || hasSecondaryFilters,
      resetFilters,
      tab,
      setTab,
      tipoFilter,
      setTipoFilter,
      metodoFilter,
      setMetodoFilter,
      statusSatFilter,
      setStatusSatFilter,
      formaPagoFilter,
      setFormaPagoFilter,
      searchQuery,
      setSearchQuery,
      periodScope,
      setPeriodScope,
      sortField,
      sortDir,
      toggleSort,
      countInCurrentPeriod,
      countInCurrentYear,
      scopedCfdis,
      emitidosCount,
      recibidosCount,
      filteredCfdis,
      sortedCfdis,
      filteredTotals
    }
  };
}
