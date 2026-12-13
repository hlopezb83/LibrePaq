import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { linkedPolizaTarget, matchLinkedPoliza } from '../../lib/linked-poliza';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import type { Poliza, PolizaType } from '../../shared/types';
import { exportPolizasCsv } from './exportPolizasCsv';
import {
  computePolizasTotals,
  filterPolizas,
  formatPolizaCopyText,
  hasPolizasUrlFilterParams,
  isPolizaDateInDifferentPeriod,
  parsePolizasUrlSearch,
  stripPolizasUrlFilterParams
} from './filterPolizas';
import { createPolizaSnapshot, isPolizaSnapshotDirty, type PolizaEditorSnapshot } from './polizaDirtyCheck';
import { isPolizaPeriodLockedForScope, resolveDraftTargetPeriod } from './polizaEditorHelpers';
import { useDraftPolizaMovements } from './useDraftPolizaMovements';
import { usePolizaEditorActions } from './usePolizaEditorActions';
import { usePolizasDataQueries } from './usePolizasDataQueries';
import { usePolizasKeyboardShortcuts } from './usePolizasKeyboardShortcuts';
import { usePolizasMutations } from './usePolizasMutations';
import { usePolizasContextSync, usePolizasSearchFilters } from './usePolizasSearchFilters';

export function usePolizasManager() {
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

  const searchFilters = usePolizasSearchFilters(urlSearchParam, currentPeriod, urlPeriodScope, urlPeriodo);
  const { filterTipo, originFilter, searchQuery, periodScope, periodFrom, periodTo, parsedMin, parsedMax } = searchFilters;
  const linked = useMemo(() => linkedPolizaTarget(routerState.location.search, activeCompanyId, searchQuery),
    [routerState.location.search, activeCompanyId, searchQuery]);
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

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingPolizaId, setEditingPolizaId] = useState<string | null>(null);
  const [editingPolizaPeriodo, setEditingPolizaPeriodo] = useState<number | null>(null);
  const [editorSessionId, setEditorSessionId] = useState(0);
  const [initialSnapshot, setInitialSnapshot] = useState<PolizaEditorSnapshot | null>(null);
  const [tipo, setTipo] = useState<PolizaType>('DIARIO');
  const [fecha, setFecha] = useState<string>(defaultPeriodDate);
  const [concepto, setConcepto] = useState('');
  const [cfdiUuids, setCfdiUuids] = useState<string[]>([]);
  const [pendingCfdiOverwriteUuid, setPendingCfdiOverwriteUuid] = useState<string | null>(null);
  const cfdiUuid = cfdiUuids[0] || '';

  const queries = usePolizasDataQueries(activeCompanyId, currentYear, currentPeriod, periodScope, periodFrom, periodTo);
  const {
    polizas, accounts, cfdis, isLoadingAccounts, isLoadingPeriodLock,
    isPeriodLocked, isPeriod13Locked, periodLocksMap, affectableAccounts
  } = queries;
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  const predictedNextFolio = useMemo(() => {
    const existingSameType = polizas.filter((p) => p.tipo === tipo && (!currentPeriod || p.periodo === currentPeriod));
    return existingSameType.reduce((max, p) => Math.max(max, p.folio), 0) + 1;
  }, [polizas, tipo, currentPeriod]);

  const draft = useDraftPolizaMovements(accounts, predictedNextFolio, setTipo, setConcepto);
  const { movements, setMovements, resetDraftMovements } = draft;
  const isDraftDirty = isPolizaSnapshotDirty(initialSnapshot, createPolizaSnapshot({ tipo, fecha, concepto, cfdiUuids, movements }));
  const isDraftDirtyRef = useRef(isDraftDirty);
  isDraftDirtyRef.current = isDraftDirty;

  usePolizasContextSync({
    activeCompanyId, defaultPeriodDate, isEditorOpen, isDraftDirty,
    onPeriodChangedWhileEditing: () => toast.info('Periodo actualizado', 'Tu borrador abierto se conservó; verifica la fecha antes de guardar.'),
    onDirtyClosedByCompanyChange: () => toast.warning('Borrador descartado por cambio de empresa', 'Guarda tu póliza antes de cambiar de empresa.'),
    onResetState: (companyChanged) => {
      if (companyChanged && dialogRef.current?.open) dialogRef.current.close();
      setIsEditorOpen(false); setEditingPolizaId(null); setEditingPolizaPeriodo(null);
      setTipo('DIARIO'); setFecha(defaultPeriodDate); setConcepto(''); setCfdiUuids([]);
      setPendingCfdiOverwriteUuid(null); setFormError(null); setConfirmDeleteId(null);
      setConfirmReverseId(null); resetCopiedPoliza();
      setIsPedimentoModalOpen(false); setIsTemplatesModalOpen(false);
      setIsImportModalOpen(false); setIsAsambleaModalOpen(false); setExpandedIds({});
      if (companyChanged) resetDraftMovements();
    }
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleDialogClose = () => { setIsEditorOpen(false); setEditingPolizaId(null); setEditingPolizaPeriodo(null); };
    dialog.addEventListener('close', handleDialogClose);
    return () => dialog.removeEventListener('close', handleDialogClose);
  }, []);

  const {
    savePolizaMutation, deletePolizaMutation, closeYearMutation,
    createPedimentoMutation, reversePolizaMutation, savePolizaTemplateMutation, reviewStatusMutation
  } = usePolizasMutations({
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isPeriod13Locked,
    isReadOnlyClient, periodScope, periodLocksMap, polizas, editingPolizaId, editingPolizaPeriodo, tipo, fecha, concepto,
    cfdiUuid, cfdiUuids, movements, accounts, dialogRef,
    onSaveSuccess: () => { setIsEditorOpen(false); setEditingPolizaId(null); setEditingPolizaPeriodo(null); },
    onPedimentoSuccess: () => setIsPedimentoModalOpen(false),
    setFormError, setConfirmDeleteId, setConfirmReverseId
  });

  const filteredPolizas = useMemo(
    () => filterPolizas(linked ? polizas.filter(p => matchLinkedPoliza(p, linked)) : polizas,
      filterTipo, originFilter, linked ? '' : searchQuery, { minAmount: parsedMin, maxAmount: parsedMax }),
    [polizas, filterTipo, originFilter, searchQuery, parsedMin, parsedMax, linked]
  );
  const filteredPolizasTotals = useMemo(() => computePolizasTotals(filteredPolizas), [filteredPolizas]);
  const isAuxiliar = (effectiveCompanyRole || '').toUpperCase() === 'AUXILIAR';

  const editorActions = usePolizaEditorActions({
    accounts, affectableAccounts, cfdis, defaultPeriodDate, periodScope, isPeriodLocked, isReadOnlyClient,
    isWriteBlocked, isAuxiliar, periodLocksMap, tipo, fecha, concepto, cfdiUuids, movements, isDraftDirtyRef,
    setEditingPolizaId, setEditingPolizaPeriodo, setTipo, setFecha, setConcepto, setCfdiUuids,
    setPendingCfdiOverwriteUuid, setFormError, setMovements, setInitialSnapshot, setEditorSessionId,
    setIsEditorOpen, applySavedTemplate: draft.applySavedTemplate
  });

  const handleSaveAsTemplate = useCallback(async (name: string) => {
    await savePolizaTemplateMutation.mutateAsync(name);
  }, [savePolizaTemplateMutation]);

  const handleExportPolizasCsv = () => {
    if (filteredPolizas.length === 0) {
      toast.info('Sin pólizas visibles para exportar', 'Ajusta los filtros o captura una póliza primero.');
      return;
    }
    exportPolizasCsv(filteredPolizas, activeCompany?.rfc || activeCompanyId, currentYear, currentPeriod);
    toast.success('Pólizas exportadas en CSV');
  };

  const isDateDifferentPeriod = useMemo(() => isPolizaDateInDifferentPeriod(fecha, currentYear, currentPeriod), [fecha, currentYear, currentPeriod]);
  const handleUseActivePeriodDate = useCallback(() => setFecha(defaultPeriodDate), [defaultPeriodDate]);

  const handleToggleCompactMode = useCallback(() => {
    setCompactMode((prev) => {
      const next = !prev;
      if (next) setExpandedIds({});
      return next;
    });
  }, []);

  usePolizasKeyboardShortcuts({
    dialogRef, isNewRequested, isLoadingAccounts, isLoadingPeriodLock,
    isWriteBlocked, accountsCount: accounts.length, openNewPolizaModal: editorActions.openNewPolizaModal,
    onToggleCompactMode: handleToggleCompactMode
  });

  const editingPoliza = editingPolizaId ? polizas.find((p) => p.id === editingPolizaId) : null;
  const isEditorPeriodLocked =
    isReadOnlyClient ||
    Boolean(isAuxiliar && editingPoliza && (editingPoliza.reviewStatus ?? 'APROBADA') === 'APROBADA') ||
    isPolizaPeriodLockedForScope({
      periodScope,
      periodo: resolveDraftTargetPeriod({ editingPolizaId, editingPolizaPeriodo, fecha, currentYear, currentPeriod }),
      isPeriodLocked,
      periodLocksMap
    });

  return {
    activeCompany, activeCompanyId, currentYear, currentPeriod, linked, historical,
    ...queries, isReadOnlyClient, effectiveCompanyRole, isWriteBlocked, isEditorPeriodLocked, dialogRef,
    filteredPolizas, filteredPolizasTotals, ...searchFilters, clearAllFilters, compactMode, setCompactMode,
    expandedIds, setExpandedIds, confirmDeleteId, setConfirmDeleteId, confirmReverseId, setConfirmReverseId,
    copiedPolizaId, isEditorOpen, setIsEditorOpen, editingPolizaId,
    editorSessionId, initialSnapshot, handleUseActivePeriodDate,
    tipo, setTipo, fecha, setFecha, concepto, setConcepto,
    cfdiUuid, cfdiUuids, pendingCfdiOverwriteUuid, setPendingCfdiOverwriteUuid, formError, setFormError,
    predictedNextFolio, isDateDifferentPeriod, savePolizaMutation, deletePolizaMutation,
    closeYearMutation, createPedimentoMutation, reversePolizaMutation, reviewStatusMutation,
    isPedimentoModalOpen, setIsPedimentoModalOpen, isTemplatesModalOpen, setIsTemplatesModalOpen,
    isImportModalOpen, setIsImportModalOpen, isAsambleaModalOpen, setIsAsambleaModalOpen,
    ...editorActions, handleSaveAsTemplate, isSavingTemplate: savePolizaTemplateMutation.isPending,
    handleCopyPoliza: (pol: Poliza) => { void copyPolizaText(formatPolizaCopyText(pol), pol.id); },
    handleExportPolizasCsv, ...draft
  };
}
