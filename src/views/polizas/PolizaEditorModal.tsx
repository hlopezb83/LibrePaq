import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cuentasParaPoliza } from './bancosDePoliza';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import type { PolizaTemplate } from '../../shared/types';
import type { DraftMovement, PolizaEditorModalProps } from './poliza-editor.types';
import { appendBlankDraftMovement, createPolizaSnapshot, isPolizaSnapshotDirty } from './polizaDirtyCheck';
import { computeManualIvaControlSummary, countMovementsMissingAccount } from './polizaEditorHelpers';
import { type PendingEditorTemplate } from './PolizaEditorConfirmBanners';
import { DialogoPoliza } from './DialogoPoliza';

export type { DraftMovement, PolizaEditorModalProps };
export { computeManualIvaControlSummary };

export function useEditorPoliza({
  dialogRef,
  isOpen,
  draftState,
  context,
  actions
}: PolizaEditorModalProps) {
  const {
    editingPolizaId, tipo, fecha, concepto, cfdiUuid, cfdiUuids, formError, movements,
    totalCargos, totalAbonos, difference, isBalanced, isDateDifferentPeriod,
    editorSessionId = 0, initialSnapshot = null
  } = draftState;
  const {
    activeCompany, currentYear, currentPeriod, isPeriodLocked, predictedNextFolio,
    pendingCfdis, allCfdis, accounts, affectableAccounts: available,
    businessSegments = [], polizaTemplates = [], isSavingTemplate = false, isPendingSave
  } = context;
  const affectableAccounts = useMemo(() => cuentasParaPoliza(available, fecha), [available, fecha]);
  const {
    onClose, setTipo, setFecha, setConcepto,
    handleSelectCfdiForForm, handleAddCfdiUuid, handleRemoveCfdiUuid,
    setFormError, setMovements, applyQuickTemplate, applySavedTemplate, onSaveAsTemplate,
    addIva16Line, autoBalanceDifference, applyBalanceToRow, onUseActivePeriodDate, onSave
  } = actions;
  const conceptoInputRef = useRef<HTMLInputElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const accountRefs = useRef<(HTMLInputElement | null)[]>([]);
  const referenciaRefs = useRef<(HTMLInputElement | null)[]>([]);
  const conceptoRefs = useRef<(HTMLInputElement | null)[]>([]);
  const cargoRefs = useRef<(HTMLInputElement | null)[]>([]);
  const abonoRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const discardOrigin = useRef<HTMLElement | null>(null);
  const cancelDiscard = useCallback(() => {
    const origin = discardOrigin.current;
    discardOrigin.current = null;
    setConfirmDiscard(false);
    requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog?.open) return;
      if (origin && dialog.contains(origin) && !origin.matches(':disabled')) origin.focus();
      else conceptoInputRef.current?.focus();
    });
  }, [dialogRef]);
  const [pendingQuickTemplate, setPendingQuickTemplate] = useState<PendingEditorTemplate | null>(null);
  const [pendingCfdiUuid, setPendingCfdiUuid] = useState<string | null>(null);
  const submitLock = useSubmitLock();

  const missingAccountCount = countMovementsMissingAccount(movements);
  const temporary = new Set(accounts.filter(a => a.code === '999-99-999').map(a => a.id));
  const pendingClassification = movements.flatMap((row, index) => temporary.has(row.accountId) ? [index] : []);

  useEffect(() => {
    setConfirmDiscard(false);
    setPendingQuickTemplate(null);
    setPendingCfdiUuid(null);
  }, [editorSessionId, editingPolizaId]);

  useEffect(() => {
    if (!isOpen) submitLock.release();
  }, [isOpen, editorSessionId, submitLock]);

  const computeIsDirty = useCallback(() => {
    const currentSnap = createPolizaSnapshot({
      tipo,
      fecha,
      concepto,
      cfdiUuids: cfdiUuids.length > 0 ? cfdiUuids : cfdiUuid ? [cfdiUuid] : [],
      movements
    });
    return isPolizaSnapshotDirty(initialSnapshot, currentSnap);
  }, [tipo, fecha, concepto, cfdiUuids, cfdiUuid, movements, initialSnapshot]);

  useUnsavedChangesGuard(isOpen && computeIsDirty());

  useEffect(() => {
    if (!isOpen || isPeriodLocked) return;
    const rafId = requestAnimationFrame(() => conceptoInputRef.current?.focus());
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, isPeriodLocked]);

  const handleRequestQuickTemplate = useCallback(
    (tpl: 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS') => {
      if (computeIsDirty()) setPendingQuickTemplate({ kind: 'quick', tpl });
      else applyQuickTemplate(tpl);
    },
    [computeIsDirty, applyQuickTemplate]
  );

  const handleRequestSavedTemplate = useCallback(
    (tpl: PolizaTemplate) => {
      if (!applySavedTemplate) return;
      if (computeIsDirty()) setPendingQuickTemplate({ kind: 'saved', tpl });
      else applySavedTemplate(tpl);
    },
    [computeIsDirty, applySavedTemplate]
  );

  const handleRequestPrimaryCfdi = useCallback(
    (uuid: string) => {
      if (uuid.trim() && computeIsDirty()) setPendingCfdiUuid(uuid);
      else handleSelectCfdiForForm(uuid, { confirmed: true });
    },
    [computeIsDirty, handleSelectCfdiForForm]
  );

  const handleSafeClose = () => {
    if (confirmDiscard) {
      requestAnimationFrame(() =>
        dialogRef.current?.querySelector<HTMLButtonElement>('[role="alertdialog"] button')?.focus()
      );
      return;
    }
    if (computeIsDirty()) {
      const active = document.activeElement;
      discardOrigin.current = active instanceof HTMLElement ? active : null;
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmDiscard) {
        e.preventDefault();
        e.stopPropagation();
        cancelDiscard();
        return;
      }
      if (e.key === 'Insert' && !isPeriodLocked && !isPendingSave && !confirmDiscard) {
        e.preventDefault();
        e.stopPropagation();
        setMovements((prev) => appendBlankDraftMovement(prev, affectableAccounts, concepto));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
        e.preventDefault();
        if (isBalanced && movements.length > 0 && missingAccountCount === 0 && !isPendingSave && !isPeriodLocked) {
          setConfirmDiscard(false);
          (document.getElementById('poliza-form') as HTMLFormElement | null)?.requestSubmit();
        }
      } else if (e.altKey && !editingPolizaId && !isPeriodLocked) {
        const tplMap: Record<string, 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS'> = {
          '1': 'GASTO_16',
          '2': 'VENTA_PPD',
          '3': 'PAGO_IMPUESTOS'
        };
        const tpl = tplMap[e.key];
        if (tpl) {
          e.preventDefault();
          e.stopPropagation();
          handleRequestQuickTemplate(tpl);
        }
      }
    };
    dialog.addEventListener('keydown', handleKeyDown);
    return () => dialog.removeEventListener('keydown', handleKeyDown);
  }, [dialogRef, confirmDiscard, cancelDiscard, isBalanced, movements.length, missingAccountCount, isPendingSave, isPeriodLocked, editingPolizaId, affectableAccounts, concepto, setMovements, handleRequestQuickTemplate]);

  return {
    initialSnapshot, missingApproval: draftState.missingApproval, editingFolio: draftState.editingFolio, editingPolizaPeriodo: draftState.editingPolizaPeriodo,
    dialogRef, isOpen, editingPolizaId, tipo, fecha, concepto, cfdiUuid, cfdiUuids, formError,
    movements, totalCargos, totalAbonos, difference, isBalanced, isDateDifferentPeriod,
    activeCompany, currentYear, currentPeriod, isPeriodLocked, predictedNextFolio,
    pendingCfdis, allCfdis, accounts, affectableAccounts, businessSegments, polizaTemplates,
    isSavingTemplate, isPendingSave, onClose, setTipo, setFecha, setConcepto,
    handleSelectCfdiForForm, handleAddCfdiUuid, handleRemoveCfdiUuid, setFormError,
    setMovements, applyQuickTemplate, applySavedTemplate, onSaveAsTemplate, addIva16Line,
    autoBalanceDifference, applyBalanceToRow, onUseActivePeriodDate, onSave, conceptoInputRef,
    submitButtonRef, accountRefs, referenciaRefs, conceptoRefs, cargoRefs, abonoRefs,
    confirmDiscard, setConfirmDiscard, cancelDiscard, pendingQuickTemplate,
    setPendingQuickTemplate, pendingCfdiUuid, setPendingCfdiUuid, submitLock,
    missingAccountCount, pendingClassification, handleRequestQuickTemplate, handleRequestSavedTemplate,
    handleRequestPrimaryCfdi, handleSafeClose
  };
}

export function PolizaEditorModal(props: PolizaEditorModalProps & { avisoCruces?: React.ReactNode }) {
  const estado = useEditorPoliza(props);
  return <DialogoPoliza {...estado} avisoCruces={props.avisoCruces} />;
}
