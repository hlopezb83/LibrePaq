import { useCallback, useEffect, useRef, useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { ModalShell } from '../../components/ui';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import type { PolizaTemplate } from '../../shared/types';
import type {
  DraftMovement,
  PolizaEditorActions,
  PolizaEditorContext,
  PolizaEditorDraftState,
  PolizaEditorModalProps
} from './poliza-editor.types';
import { appendBlankDraftMovement, createPolizaSnapshot, isPolizaSnapshotDirty } from './polizaDirtyCheck';
import { computeManualIvaControlSummary, countMovementsMissingAccount } from './polizaEditorHelpers';
import { PolizaEditorConfirmBanners, type PendingEditorTemplate } from './PolizaEditorConfirmBanners';
import { PolizaEditorFooter } from './PolizaEditorFooter';
import { PolizaEditorHeader } from './PolizaEditorHeader';
import {
  PolizaEditorSubtitle,
  PolizaEditorTitle,
  PolizaShortcutsPopover
} from './PolizaEditorTitleBar';
import { PolizaMovementsTable } from './PolizaMovementsTable';
export type {
  DraftMovement,
  PolizaEditorActions,
  PolizaEditorContext,
  PolizaEditorDraftState,
  PolizaEditorModalProps
};
export { computeManualIvaControlSummary };

export function PolizaEditorModal({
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
    pendingCfdis, allCfdis, accounts, affectableAccounts,
    businessSegments = [], polizaTemplates = [], isSavingTemplate = false, isPendingSave
  } = context;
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

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      titleId="modal-poliza-title"
      title={
        <PolizaEditorTitle
          editingPolizaId={editingPolizaId}
          isPeriodLocked={isPeriodLocked}
          predictedNextFolio={predictedNextFolio}
          tipo={tipo}
        />
      }
      subtitle={
        <PolizaEditorSubtitle
          activeCompany={activeCompany}
          currentYear={currentYear}
          currentPeriod={currentPeriod}
        />
      }
      icon={<ReceiptText className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      maxWidth="6xl"
      busy={isPendingSave}
      deferClose={true}
      closeLabel="Cerrar captura de póliza"
      usePortal={true}
      headerExtra={<PolizaShortcutsPopover editingPolizaId={editingPolizaId} />}
      bodyClassName="p-3! sm:p-4! space-y-3 overflow-x-hidden scrollable-panel"
      footerJustify="between"
      footer={
        <PolizaEditorFooter
          isBalanced={isBalanced}
          totalCargos={totalCargos}
          totalAbonos={totalAbonos}
          difference={difference}
          missingAccountCount={missingAccountCount}
          isPendingSave={isPendingSave}
          isPeriodLocked={isPeriodLocked}
          editingPolizaId={editingPolizaId}
          submitButtonRef={submitButtonRef}
          autoBalanceDifference={autoBalanceDifference}
          onSaveAsTemplate={onSaveAsTemplate}
          isSavingTemplate={isSavingTemplate}
          confirmDiscard={confirmDiscard}
          onCancelDiscard={cancelDiscard}
          onConfirmDiscard={() => {
            setConfirmDiscard(false);
            onClose();
          }}
          onCancel={handleSafeClose}
        />
      }
    >
      <PolizaEditorHeader
        editingPolizaId={editingPolizaId}
        currentYear={currentYear}
        currentPeriod={currentPeriod}
        isPeriodLocked={isPeriodLocked}
        tipo={tipo}
        setTipo={setTipo}
        fecha={fecha}
        setFecha={setFecha}
        concepto={concepto}
        setConcepto={setConcepto}
        conceptoInputRef={conceptoInputRef}
        onConceptoEnter={() => {
          accountRefs.current[0]?.focus();
          accountRefs.current[0]?.select();
        }}
        cfdiUuids={cfdiUuids}
        pendingCfdis={pendingCfdis}
        allCfdis={allCfdis}
        handleSelectCfdiForForm={handleRequestPrimaryCfdi}
        handleAddCfdiUuid={handleAddCfdiUuid}
        handleRemoveCfdiUuid={handleRemoveCfdiUuid}
        formError={formError}
        isDateDifferentPeriod={isDateDifferentPeriod}
        onUseActivePeriodDate={onUseActivePeriodDate}
        applyQuickTemplate={handleRequestQuickTemplate}
        polizaTemplates={polizaTemplates}
        applySavedTemplate={applySavedTemplate ? handleRequestSavedTemplate : undefined}
      />

      <PolizaEditorConfirmBanners
        pendingQuickTemplate={pendingQuickTemplate}
        pendingCfdiUuid={pendingCfdiUuid}
        onCancelTemplate={() => setPendingQuickTemplate(null)}
        onConfirmTemplate={(pending) => {
          if (pending.kind === 'saved') applySavedTemplate?.(pending.tpl);
          else applyQuickTemplate(pending.tpl);
          setPendingQuickTemplate(null);
        }}
        onCancelCfdi={() => setPendingCfdiUuid(null)}
        onConfirmCfdi={(uuid) => {
          handleSelectCfdiForForm(uuid, { confirmed: true });
          setPendingCfdiUuid(null);
        }}
      />

      <form
        id="poliza-form"
        method="post"
        className="w-full min-w-0 max-w-full"
        onSubmit={(e) => {
          e.preventDefault();
          if (isPendingSave || isPeriodLocked || missingAccountCount > 0 || !isBalanced) return;
          void submitLock.runLocked(async () => {
            setConfirmDiscard(false);
            setFormError(null);
            await Promise.resolve(onSave() as unknown);
          });
        }}
      >
        <PolizaMovementsTable
          isPeriodLocked={isPeriodLocked}
          movements={movements}
          setMovements={setMovements}
          accounts={accounts}
          affectableAccounts={affectableAccounts}
          businessSegments={businessSegments}
          cfdiUuids={cfdiUuids}
          allCfdis={allCfdis}
          concepto={concepto}
          difference={difference}
          totalCargos={totalCargos}
          totalAbonos={totalAbonos}
          accountRefs={accountRefs}
          referenciaRefs={referenciaRefs}
          conceptoRefs={conceptoRefs}
          cargoRefs={cargoRefs}
          abonoRefs={abonoRefs}
          addIva16Line={addIva16Line}
          autoBalanceDifference={autoBalanceDifference}
          applyBalanceToRow={applyBalanceToRow}
          onLastRowSubmitFocus={() => submitButtonRef.current?.focus()}
        />
        {cfdiUuids.length === 0 && !cfdiUuid && (() => {
          const ivaCtrl = computeManualIvaControlSummary(movements, accounts);
          return (
            <div className="mt-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
              <span className="font-semibold text-slate-800">Control de IVA (Manual):</span>
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span>Base: ${ivaCtrl.baseOperacion.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                <span>IVA Acred. (118): ${ivaCtrl.ivaAcreditable.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                <span>IVA Tras. (208): ${ivaCtrl.ivaTrasladado.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
              </div>
            </div>
          );
        })()}
      </form>
    </ModalShell>
  );
}
