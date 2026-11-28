import { useEffect, useRef, useState } from 'react';
import type { PolizaType } from '../../shared/types';
import type { PolizaPeriodScope } from './filterPolizas';

export function usePolizasContextSync(params: {
  activeCompanyId: string;
  defaultPeriodDate: string;
  isEditorOpen: boolean;
  isDraftDirty: boolean;
  onPeriodChangedWhileEditing: () => void;
  onDirtyClosedByCompanyChange: () => void;
  onResetState: (companyChanged: boolean) => void;
}) {
  const isEditorOpenRef = useRef(params.isEditorOpen);
  isEditorOpenRef.current = params.isEditorOpen;
  const isDraftDirtyRef = useRef(params.isDraftDirty);
  isDraftDirtyRef.current = params.isDraftDirty;
  const callbacksRef = useRef(params);
  callbacksRef.current = params;
  const prevCompanyRef = useRef(params.activeCompanyId);
  const prevDateRef = useRef(params.defaultPeriodDate);

  useEffect(() => {
    const companyChanged = prevCompanyRef.current !== params.activeCompanyId;
    const dateChanged = prevDateRef.current !== params.defaultPeriodDate;
    prevCompanyRef.current = params.activeCompanyId;
    prevDateRef.current = params.defaultPeriodDate;
    if (!companyChanged && isEditorOpenRef.current) {
      if (dateChanged && isDraftDirtyRef.current) callbacksRef.current.onPeriodChangedWhileEditing();
      return;
    }
    if (companyChanged && isEditorOpenRef.current && isDraftDirtyRef.current) {
      callbacksRef.current.onDirtyClosedByCompanyChange();
    }
    callbacksRef.current.onResetState(companyChanged);
  }, [params.activeCompanyId, params.defaultPeriodDate]);
}

export function usePolizasSearchFilters(
  urlSearchParam: string,
  currentPeriod?: number,
  urlPeriodScope: PolizaPeriodScope | null = null,
  urlPeriodo: number | null = null
) {
  const [filterTipo, setFilterTipo] = useState<'ALL' | PolizaType>('ALL');
  const [originFilter, setOriginFilter] = useState<'ALL' | 'WITH_CFDI' | 'MANUAL'>('ALL');
  const [searchQuery, setSearchQuery] = useState(() => urlSearchParam);
  const [periodScope, setPeriodScope] = useState<PolizaPeriodScope>(() => {
    if (urlPeriodo && (!currentPeriod || urlPeriodo !== currentPeriod)) {
      return urlPeriodScope === 'YTD' && urlPeriodo <= (currentPeriod ?? 12) ? 'YTD' : 'RANGE';
    }
    return urlPeriodScope ?? 'CURRENT';
  });
  const [periodFrom, setPeriodFrom] = useState<number>(() =>
    urlPeriodo && (!currentPeriod || urlPeriodo !== currentPeriod) ? urlPeriodo : 1
  );
  const [periodTo, setPeriodTo] = useState<number>(() =>
    urlPeriodo && (!currentPeriod || urlPeriodo !== currentPeriod) ? urlPeriodo : (currentPeriod ?? 12)
  );
  const [minAmount, setMinAmount] = useState<string>('');
  const [maxAmount, setMaxAmount] = useState<string>('');

  useEffect(() => {
    if (urlSearchParam) {
      setSearchQuery(urlSearchParam);
    }
  }, [urlSearchParam]);

  useEffect(() => {
    if (urlPeriodo && (!currentPeriod || urlPeriodo !== currentPeriod)) {
      if (urlPeriodScope === 'YTD' && urlPeriodo <= (currentPeriod ?? 12)) {
        setPeriodScope('YTD');
        setPeriodFrom(1);
        setPeriodTo(currentPeriod ?? 12);
      } else {
        setPeriodScope('RANGE');
        setPeriodFrom(urlPeriodo);
        setPeriodTo(urlPeriodo);
      }
    } else if (urlPeriodScope) {
      setPeriodScope(urlPeriodScope);
    }
  }, [urlPeriodo, urlPeriodScope, currentPeriod]);

  useEffect(() => {
    if (currentPeriod && periodScope !== 'RANGE') {
      setPeriodTo(currentPeriod);
    }
  }, [currentPeriod, periodScope]);

  const parsedMin = minAmount.trim() !== '' ? Number(minAmount) : null;
  const parsedMax = maxAmount.trim() !== '' ? Number(maxAmount) : null;
  const hasAdvancedFilters =
    filterTipo !== 'ALL' ||
    originFilter !== 'ALL' ||
    searchQuery.trim() !== '' ||
    periodScope !== 'CURRENT' ||
    minAmount.trim() !== '' ||
    maxAmount.trim() !== '';

  const clearAllFilters = () => {
    setFilterTipo('ALL');
    setOriginFilter('ALL');
    setSearchQuery('');
    setPeriodScope('CURRENT');
    setPeriodFrom(1);
    setPeriodTo(currentPeriod ?? 12);
    setMinAmount('');
    setMaxAmount('');
  };

  return {
    filterTipo,
    setFilterTipo,
    originFilter,
    setOriginFilter,
    searchQuery,
    setSearchQuery,
    periodScope,
    setPeriodScope,
    periodFrom,
    setPeriodFrom,
    periodTo,
    setPeriodTo,
    minAmount,
    setMinAmount,
    maxAmount,
    setMaxAmount,
    parsedMin: parsedMin !== null && Number.isFinite(parsedMin) ? parsedMin : null,
    parsedMax: parsedMax !== null && Number.isFinite(parsedMax) ? parsedMax : null,
    hasAdvancedFilters,
    clearAllFilters
  };
}
