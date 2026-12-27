import { Landmark } from 'lucide-react';
import { AlertBanner, Button, FormField, InlineConfirm, Input, ModalShell, Select } from '../../components/ui';
import type { useRegistroMovimiento } from './AddBankStatementLineModal';
import { c135, c80 } from '../../components/ui/cls';

export function RegistroMovimientoFormulario(estado: ReturnType<typeof useRegistroMovimiento>) {
  const {
    addBankModalRef, isOpen, bFecha, setBFecha, bRef, setBRef, bDesc, setBDesc, bTipo,
    setBTipo, bMonto, setBMonto, onAddBankLineSubmit, isAddBankLinePending, isWriteLocked,
    activeYear, activePeriod, montoDraft, setMontoDraft, confirmDiscard, setConfirmDiscard,
    trimmedRef, trimmedDesc, handleClose, handleConfirmDiscard, isOutOfPeriod
  } = estado;

  return (
    <ModalShell
      dialogRef={addBankModalRef}
      isOpen={isOpen}
      onClose={handleClose}
      deferClose={true}
      title="Registrar Movimiento en Estado de Cuenta"
      subtitle="Captura manual para conciliar partidas"
      icon={<Landmark className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      titleId="modal-add-bank-title"
      maxWidth="md"
      busy={isAddBankLinePending}
      closeLabel="Cerrar modal"
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={isAddBankLinePending}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form="add-bank-line-form"
            variant="primary"
            loading={isAddBankLinePending}
            disabled={isWriteLocked || bMonto <= 0 || !bFecha || !trimmedRef || !trimmedDesc}
          >
            {isAddBankLinePending ? 'Registrando...' : 'Guardar Partida'}
          </Button>
        </>
      }
    >
      <form
        id="add-bank-line-form"
        onSubmit={(e) => {
          if (!trimmedRef || !trimmedDesc || bMonto <= 0) {
            e.preventDefault();
            return;
          }
          onAddBankLineSubmit(e);
        }}
        className="space-y-3.5"
      >
        {isOutOfPeriod && (
          <AlertBanner tone="warning">
            La fecha capturada está fuera del periodo contable activo (P{String(activePeriod).padStart(2, '0')}/{activeYear}).
          </AlertBanner>
        )}
        <FormField label="Fecha del Movimiento Bancario" htmlFor="bank-line-date" required>
          <Input
            id="bank-line-date"
            type="date"
            required
            disabled={isWriteLocked}
            value={bFecha}
            onChange={(e) => setBFecha(e.target.value)}
            className="font-mono"
          />
        </FormField>

        <div className={c135}>
          <FormField label="Tipo de Operación" htmlFor="bank-line-type" required>
            <Select
              id="bank-line-type"
              disabled={isWriteLocked}
              value={bTipo}
              onChange={(e) => setBTipo(e.target.value as 'CARGO' | 'ABONO')}
              className="font-semibold"
            >
              <option value="CARGO">Cargo (Retiro / Salida)</option>
              <option value="ABONO">Abono (Depósito / Entrada)</option>
            </Select>
          </FormField>

          <FormField label="Importe $" htmlFor="bank-line-amount" required>
            <Input
              id="bank-line-amount"
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              required
              disabled={isWriteLocked}
              value={montoDraft}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9.]/g, '');
                const dotIdx = raw.indexOf('.');
                const cleaned = dotIdx === -1 ? raw : raw.slice(0, dotIdx + 1) + raw.slice(dotIdx + 1).replace(/\./g, '');
                setMontoDraft(cleaned);
                const n = Number(cleaned);
                setBMonto(Number.isFinite(n) && n >= 0 ? n : 0);
              }}
              onBlur={() => {
                const n = Number(montoDraft);
                if (!Number.isFinite(n) || n <= 0) {
                  setMontoDraft('');
                  setBMonto(0);
                } else {
                  setMontoDraft(String(n));
                  setBMonto(n);
                }
              }}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
        </div>

        <FormField
          label="Referencia o Folio Bancario"
          htmlFor="bank-line-ref"
          required
          error={bRef.length > 0 && !trimmedRef ? 'La referencia no puede estar vacía.' : undefined}
        >
          <Input
            id="bank-line-ref"
            type="text"
            required
            disabled={isWriteLocked}
            value={bRef}
            onChange={(e) => setBRef(e.target.value)}
            className="font-mono uppercase"
          />
        </FormField>

        <FormField
          label="Descripción en Estado de Cuenta"
          htmlFor="bank-line-desc"
          required
          error={bDesc.length > 0 && !trimmedDesc ? 'La descripción no puede estar vacía.' : undefined}
        >
          <Input
            id="bank-line-desc"
            type="text"
            required
            disabled={isWriteLocked}
            value={bDesc}
            onChange={(e) => setBDesc(e.target.value)}
          />
        </FormField>

        {confirmDiscard && (
          <InlineConfirm
            tone="warning"
            message="Tienes datos capturados sin guardar. ¿Descartarlos y cerrar?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={handleConfirmDiscard}
            className={c80}
          />
        )}
      </form>
    </ModalShell>
  );
}
