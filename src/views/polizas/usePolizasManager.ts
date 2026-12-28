import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchLinkedPoliza } from '../../lib/linked-poliza';
import type { Poliza, PolizaType } from '../../shared/types';
import { exportPolizasCsv } from './exportPolizasCsv';
import { computePolizasTotals, filterPolizas, formatPolizaCopyText, isPolizaDateInDifferentPeriod } from './filterPolizas';
import { createPolizaSnapshot, isPolizaSnapshotDirty, type PolizaEditorSnapshot } from './polizaDirtyCheck';
import { isPolizaPeriodLockedForScope, resolveDraftTargetPeriod } from './polizaEditorHelpers';
import { useDraftPolizaMovements } from './useDraftPolizaMovements';
import { usePolizaEditorActions } from './usePolizaEditorActions';
import { usePolizasDataQueries } from './usePolizasDataQueries';
import { usePolizasKeyboardShortcuts } from './usePolizasKeyboardShortcuts';
import { usePolizasMutations } from './usePolizasMutations';
import { usePolizasContextSync } from './usePolizasSearchFilters';
import { useEstadoListadoPolizas } from './useEstadoListadoPolizas';

export function usePolizasManager() {
  const {
    activeCompany, activeCompanyId, effectiveCompanyRole, toast, dialogRef, currentPeriod,
    isNewRequested, searchFilters, filterTipo, originFilter, searchQuery, periodScope,
    periodFrom, periodTo, parsedMin, parsedMax, linked, currentYear, historical,
    isReadOnlyClient, defaultPeriodDate, formError, setFormError, compactMode, setCompactMode,
    expandedIds, setExpandedIds, confirmDeleteId, setConfirmDeleteId, confirmReverseId,
    setConfirmReverseId, copiedPolizaId, copyPolizaText, resetCopiedPoliza,
    isPedimentoModalOpen, setIsPedimentoModalOpen, isTemplatesModalOpen,
    setIsTemplatesModalOpen, isImportModalOpen, setIsImportModalOpen, isAsambleaModalOpen,
    setIsAsambleaModalOpen, clearAllFilters
  } = useEstadoListadoPolizas();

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

  const queries = usePolizasDataQueries({ linked, filterTipo, originFilter, searchQuery, parsedMin, parsedMax },
    isEditorOpen, activeCompanyId, currentYear, currentPeriod, periodScope, periodFrom, periodTo);
  const {
    polizas, accounts, cfdis, isLoadingAccounts, isLoadingPeriodLock,
    isPeriodLocked, isPeriod13Locked, periodLocksMap, affectableAccounts
  } = queries;
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  const predictedNextFolio = useMemo(() => {
    if (queries.summary) return (queries.summary.last[tipo] ?? 0) + 1;
    const existingSameType = polizas.filter((p) => p.tipo === tipo && (!currentPeriod || p.periodo === currentPeriod));
    return existingSameType.reduce((max, p) => Math.max(max, p.folio), 0) + 1;
  }, [polizas, tipo, currentPeriod, queries.summary]);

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
    () => queries.summary ? polizas : filterPolizas(linked ? polizas.filter(p => matchLinkedPoliza(p, linked)) : polizas,
      filterTipo, originFilter, linked ? '' : searchQuery, { minAmount: parsedMin, maxAmount: parsedMax }),
    [queries.summary, polizas, filterTipo, originFilter, searchQuery, parsedMin, parsedMax, linked]
  );
  const filteredPolizasTotals = useMemo(() => queries.summary?.totals ?? computePolizasTotals(filteredPolizas), [queries.summary, filteredPolizas]);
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

  const handleExportPolizasCsv = async () => {
    if (filteredPolizas.length === 0) {
      toast.info('Sin pólizas visibles para exportar', 'Ajusta los filtros o captura una póliza primero.');
      return;
    }
    try {
      const list = await queries.readAll(filteredPolizas);
      exportPolizasCsv(list, activeCompany?.rfc || activeCompanyId, currentYear, currentPeriod);
      toast.success('Pólizas exportadas en CSV');
    } catch {
      toast.error('No se pudo recuperar la lista completa de pólizas. Actualiza la consulta.');
    }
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
    missingApproval: editingPoliza?.origin === 'ADD_AUTO' && (editingPoliza.reviewStatus ?? 'APROBADA') === 'APROBADA' &&
      (!editingPoliza.approvedBy || !editingPoliza.approvedAt),
    editingFolio: editingPoliza?.folio, editingPolizaPeriodo,
    editorSessionId, initialSnapshot, handleUseActivePeriodDate,
    tipo, setTipo, fecha, setFecha, concepto, setConcepto,
    cfdiUuid, cfdiUuids, setCfdiUuids, pendingCfdiOverwriteUuid, setPendingCfdiOverwriteUuid, formError, setFormError,
    predictedNextFolio, isDateDifferentPeriod, savePolizaMutation, deletePolizaMutation,
    closeYearMutation, createPedimentoMutation, reversePolizaMutation, reviewStatusMutation,
    isPedimentoModalOpen, setIsPedimentoModalOpen, isTemplatesModalOpen, setIsTemplatesModalOpen,
    isImportModalOpen, setIsImportModalOpen, isAsambleaModalOpen, setIsAsambleaModalOpen,
    ...editorActions, handleSaveAsTemplate, isSavingTemplate: savePolizaTemplateMutation.isPending,
    handleCopyPoliza: (pol: Poliza) => { void copyPolizaText(formatPolizaCopyText(pol), pol.id); },
    handleExportPolizasCsv, ...draft
  };
}
