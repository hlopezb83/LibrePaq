import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { linkedPolizaTarget } from '../../lib/linked-poliza';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { hasPolizasUrlFilterParams, parsePolizasUrlSearch, stripPolizasUrlFilterParams } from './filterPolizas';
import { usePolizasSearchFilters } from './usePolizasSearchFilters';

export function useEstadoListadoPolizas() {
  const { activeCompany, activeCompanyId, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient, effectiveCompanyRole } = useCompany();
  const navigate = useNavigate();
  const routerState = useRouterState();
  const toast = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const currentPeriod = activeCompany?.currentPeriod;

  const { urlSearchParam, isNewRequested, urlPeriodScope, urlPeriodo } = useMemo(
    () => parsePolizasUrlSearch(routerState.location.search),
    [routerState.location.search]
  );

  // El enlace exacto determina la consulta desde el primer render, incluso si el
  // listado conserva una búsqueda o un rango anterior al cambiar de póliza.
  const linked = useMemo(() => linkedPolizaTarget(routerState.location.search, activeCompanyId, urlSearchParam),
    [routerState.location.search, activeCompanyId, urlSearchParam]);
  const list = usePolizasSearchFilters(linked ? '' : urlSearchParam, currentPeriod,
    linked ? null : urlPeriodScope, linked ? null : urlPeriodo);
  const searchFilters: typeof list = linked ? {
    ...list, searchQuery: urlSearchParam, filterTipo: 'ALL', originFilter: 'ALL',
    minAmount: '', maxAmount: '', parsedMin: null, parsedMax: null, hasAdvancedFilters: true,
    periodScope: linked.period === currentPeriod ? 'CURRENT' : 'RANGE',
    periodFrom: linked.period, periodTo: linked.period
  } : list;
  const { filterTipo, originFilter, searchQuery, periodScope, periodFrom, periodTo, parsedMin, parsedMax } = searchFilters;
  const currentYear = linked?.year ?? activeCompany?.currentYear;
  const historical = Boolean(linked && linked.year !== activeCompany?.currentYear);
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient || historical);
  const defaultPeriodDate = getDefaultDateForPeriod(currentYear, currentPeriod);
  const [formError, setFormError] = useState<string | null>(null);
  const [compactMode, setCompactMode] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmReverseId, setConfirmReverseId] = useState<string | null>(null);
  const {
    copiedKey: copiedPolizaId,
    copy: copyPolizaText,
    reset: resetCopiedPoliza
  } = useCopyToClipboard<string>({
    defaultDurationMs: 2500,
    onSuccess: () => toast.success('Asiento copiado al portapapeles'),
    onError: () => toast.error('No se pudo copiar al portapapeles')
  });
  const [isPedimentoModalOpen, setIsPedimentoModalOpen] = useState(false);
  const [isTemplatesModalOpen, setIsTemplatesModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isAsambleaModalOpen, setIsAsambleaModalOpen] = useState(false);

  const urlSearchCompanyId = useMemo(() => {
    const raw = (routerState.location.search as Record<string, unknown> | undefined)?.companyId;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : '';
  }, [routerState.location.search]);

  const clearPolizasUrlParams = useCallback(() => {
    if (routerState.location.pathname !== '/polizas') return;
    if (!hasPolizasUrlFilterParams(routerState.location.search)) return;
    void navigate({
      to: '/polizas',
      search: (prev) => stripPolizasUrlFilterParams(prev as Record<string, unknown>),
      replace: true
    });
  }, [navigate, routerState.location.pathname, routerState.location.search]);

  const clearAllFilters = useCallback(() => {
    searchFilters.clearAllFilters();
    clearPolizasUrlParams();
  }, [searchFilters, clearPolizasUrlParams]);

  const clearStateFiltersRef = useRef(searchFilters.clearAllFilters);
  clearStateFiltersRef.current = searchFilters.clearAllFilters;
  const clearAllFiltersRef = useRef(clearAllFilters);
  clearAllFiltersRef.current = clearAllFilters;
  const prevFilterCompanyIdRef = useRef(activeCompanyId);
  const prevUrlCompanyIdRef = useRef(urlSearchCompanyId);
  useEffect(() => {
    const prevCompany = prevFilterCompanyIdRef.current;
    const prevUrlCompany = prevUrlCompanyIdRef.current;
    prevUrlCompanyIdRef.current = urlSearchCompanyId;
    if (prevCompany !== activeCompanyId) {
      prevFilterCompanyIdRef.current = activeCompanyId;
      // Si la URL ya traía la empresa destino al montar/sincronizar el enlace profundo, solo limpia estado local y preserva el deep-link.
      if (prevUrlCompany && prevUrlCompany === activeCompanyId) {
        clearStateFiltersRef.current();
      } else {
        clearAllFiltersRef.current();
      }
    }
  }, [activeCompanyId, urlSearchCompanyId]);


  return {
    activeCompany, activeCompanyId, effectiveCompanyRole, toast, dialogRef, currentPeriod,
    isNewRequested, searchFilters, filterTipo, originFilter, searchQuery, periodScope,
    periodFrom, periodTo, parsedMin, parsedMax, linked, currentYear, historical,
    isReadOnlyClient, defaultPeriodDate, formError, setFormError, compactMode, setCompactMode,
    expandedIds, setExpandedIds, confirmDeleteId, setConfirmDeleteId, confirmReverseId,
    setConfirmReverseId, copiedPolizaId, copyPolizaText, resetCopiedPoliza,
    isPedimentoModalOpen, setIsPedimentoModalOpen, isTemplatesModalOpen,
    setIsTemplatesModalOpen, isImportModalOpen, setIsImportModalOpen, isAsambleaModalOpen,
    setIsAsambleaModalOpen, clearAllFilters
  };
}
