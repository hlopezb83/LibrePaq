import { RevisionCambios, ClasificacionEditor } from './RevisionCambios';
import { formatShortDate } from '../../lib/formatters';
import { ReceiptText } from 'lucide-react';
import { ModalShell } from '../../components/ui';
import { computeManualIvaControlSummary } from './polizaEditorHelpers';
import { PolizaEditorConfirmBanners } from './PolizaEditorConfirmBanners';
import { PolizaEditorFooter } from './PolizaEditorFooter';
import { PolizaEditorHeader } from './PolizaEditorHeader';
import { PolizaEditorSubtitle, PolizaEditorTitle, PolizaShortcutsPopover } from './PolizaEditorTitleBar';
import { PolizaMovementsTable } from './PolizaMovementsTable';
import type { useEditorPoliza } from './PolizaEditorModal';

export function DialogoPoliza(estado: ReturnType<typeof useEditorPoliza> & { avisoCruces?: React.ReactNode }) {
  const {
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
    missingAccountCount, handleRequestQuickTemplate, handleRequestSavedTemplate,
    handleRequestPrimaryCfdi, handleSafeClose
  } = estado;

  const { editingFolio, editingPolizaPeriodo, initialSnapshot } = estado;
  const editing = !!editingPolizaId && editingFolio != null;
  const month = Number(fecha.slice(5, 7));
  const target = editingPolizaPeriodo === 13 && month === 12 ? 13 : month;
  const period = (n: number) => 'P' + String(n).padStart(2, '0');
  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      titleId="modal-poliza-title"
      title={
        editing ? <span className="block whitespace-normal text-sm font-bold">
          Editar {(initialSnapshot?.tipo ?? tipo).toLowerCase()} {editingFolio}
          {fecha && ' · ' + formatShortDate(fecha) + ' · ' + period(target)}
        </span> : <PolizaEditorTitle
          editingPolizaId={editingPolizaId}
          isPeriodLocked={isPeriodLocked}
          predictedNextFolio={predictedNextFolio}
          tipo={tipo}
        />
      }
      subtitle={
        editing && isDateDifferentPeriod && currentPeriod ? <span className="block whitespace-normal text-xs text-amber-900">
          Periodo activo {period(currentPeriod)}/{currentYear} · {fecha ? 'Asiento ' + period(target) + '/' + fecha.slice(0, 4) : 'Falta la fecha'}
        </span> : <PolizaEditorSubtitle
          activeCompany={activeCompany}
          currentYear={currentYear}
          currentPeriod={currentPeriod}
        />
      }
      icon={<ReceiptText className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      maxWidth="6xl"
      dialogClassName="max-sm:[&>header>div>div>div:first-child]:min-w-0 max-sm:[&>header]:py-2"
      busy={isPendingSave}
      deferClose={true}
      closeLabel="Cerrar captura de póliza"
      usePortal={true}
      headerExtra={<PolizaShortcutsPopover editingPolizaId={editingPolizaId} />}
      bodyClassName="p-3! sm:p-4! space-y-3 overflow-x-hidden scrollable-panel"
      footerJustify="between"
      footer={
        <>
        {editingPolizaId && initialSnapshot && <RevisionCambios original={initialSnapshot} movements={movements}
          accounts={accounts} fecha={fecha} pending={isPendingSave} />}
        <PolizaEditorFooter
          isBalanced={isBalanced}
          totalCargos={totalCargos} totalAbonos={totalAbonos}
          difference={difference}
          missingAccountCount={missingAccountCount}
          classificationPending={estado.pendingClassification.length > 0}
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
        </>
      }
    >
      {estado.avisoCruces}
      <ClasificacionEditor estado={estado} />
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
        isDateDifferentPeriod={!editing && isDateDifferentPeriod}
        onUseActivePeriodDate={editingPolizaId ? undefined : onUseActivePeriodDate}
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
