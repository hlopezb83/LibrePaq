import { ArrowRightLeft } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, ModalShell, Select } from '../../components/ui';
import { MESES_SAT } from '../../shared/sat-constants';
import type { useReclasificacion } from './ReclassifyAccountModal';

export function Reclasificacion(estado: ReturnType<typeof useReclasificacion>) {
  const {
    isOpen, currentYear, onClose, dialogRef, submitLock, affectableAccounts, fromAccountId,
    setFromAccountId, toAccountId, setToAccountId, confirmImpact, setConfirmImpact, formError,
    showDiscardConfirm, setShowDiscardConfirm, isDirty, requestClose, minPeriod, maxPeriod,
    overlapsLockedPeriod, lockedPeriodsLabel, fromAccount, toAccount, reclassifyMutation,
    isSubmitDisabled, disabledReason, periodSelectors
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={requestClose}
      busy={reclassifyMutation.isPending}
      deferClose={isDirty}
      usePortal={true}
      maxWidth="lg"
      titleId="reclassify-modal-title"
      title="Reclasificación Masiva de Cuentas"
      subtitle={`Traslada movimientos entre cuentas afectables en ${currentYear} respetando candados SAT.`}
      icon={<ArrowRightLeft className="w-5 h-5" aria-hidden="true" />}
      iconTone="amber"
      closeLabel="Cerrar modal de reclasificación"
      footer={
        <>
          <Button
            variant="secondary"
            size="md"
            disabled={reclassifyMutation.isPending}
            onClick={requestClose}
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={reclassifyMutation.isPending}
            disabled={isSubmitDisabled}
            title={disabledReason}
            onClick={() => {
              if (!isSubmitDisabled && submitLock.tryAcquire()) reclassifyMutation.mutate();
            }}
            leftIcon={<ArrowRightLeft className="w-4 h-4" aria-hidden="true" />}
          >
            {reclassifyMutation.isPending ? 'Reclasificando...' : 'Ejecutar Reclasificación'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {showDiscardConfirm && isDirty && (
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en la reclasificación. ¿Deseas descartarlos?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setShowDiscardConfirm(false)}
            onConfirm={() => { setShowDiscardConfirm(false); onClose(); }}
            className="w-full justify-between"
          />
        )}
        {formError && <AlertBanner tone="danger">{formError}</AlertBanner>}

        {overlapsLockedPeriod && (
          <AlertBanner tone="danger">
            El rango seleccionado (P{String(minPeriod).padStart(2, '0')}–P{String(maxPeriod).padStart(2, '0')}) incluye periodos bloqueados ante el SAT: {lockedPeriodsLabel}/{currentYear}.
          </AlertBanner>
        )}

        <FormField label="Cuenta Origen (afectable)" htmlFor="reclass-from">
          <Select
            id="reclass-from"
            value={fromAccountId}
            onChange={(e) => {
              const nextFrom = e.target.value;
              setFromAccountId(nextFrom);
              if (nextFrom === toAccountId) {
                const nextDistinct = affectableAccounts.find((a) => a.id !== nextFrom)?.id || '';
                setToAccountId(nextDistinct);
              }
            }}
            className="font-mono"
          >
            {affectableAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.code} — {acc.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="Cuenta Destino (afectable)" htmlFor="reclass-to">
          <Select
            id="reclass-to"
            value={toAccountId}
            onChange={(e) => setToAccountId(e.target.value)}
            className="font-mono"
          >
            {affectableAccounts
              .filter((acc) => acc.id !== fromAccountId)
              .map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} — {acc.name}
                </option>
              ))}
          </Select>
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {periodSelectors.map((sel) => (
            <FormField key={sel.id} label={sel.label} htmlFor={sel.id}>
              <Select
                id={sel.id}
                value={sel.value}
                onChange={(e) => sel.onChange(Number(e.target.value))}
                className="font-mono"
              >
                {MESES_SAT.map((m) => (
                  <option key={m.periodo} value={m.periodo}>
                    P{String(m.periodo).padStart(2, '0')} — {m.nombre}
                  </option>
                ))}
              </Select>
            </FormField>
          ))}
        </div>

        {fromAccount && toAccount && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="font-bold text-slate-800">Resumen de Impacto</div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              Se reasignarán todos los movimientos de{' '}
              <strong className="font-mono text-slate-900">{fromAccount.code}</strong> ({fromAccount.name}) hacia{' '}
              <strong className="font-mono text-slate-900">{toAccount.code}</strong> ({toAccount.name}) en{' '}
              <strong className="font-mono tabular-nums">
                P{String(minPeriod).padStart(2, '0')}–P{String(maxPeriod).padStart(2, '0')}/{currentYear}
              </strong>.
            </p>
            <Checkbox
              checked={confirmImpact}
              onChange={setConfirmImpact}
              containerClassName="pt-1"
              label={
                <span className="text-[11px] font-semibold text-slate-800">
                  Confirmo trasladar los movimientos del rango seleccionado (acción masiva sobre pólizas abiertas).
                </span>
              }
            />
          </div>
        )}

        <AlertBanner tone="warning" title="Protección de Candado SAT:">
          Si cualquiera de los periodos afectados tiene candado fiscal activo, la operación será rechazada automáticamente sin alterar las pólizas cerradas.
        </AlertBanner>
      </div>
    </ModalShell>
  );
}
