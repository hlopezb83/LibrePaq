import { DetalleMovimiento } from './DetalleMovimiento';
import { Sparkles } from 'lucide-react';
import { Button, Checkbox, FormField, InlineConfirm, ModalShell, Select } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { BankLinePolizaMultiLines, BankLineSinglePreviewTable } from './BankLinePolizaMultiLines';
import type { usePolizaBancaria } from './BankLinePolizaModal';
export function PolizaBancariaFormulario(estado: ReturnType<typeof usePolizaBancaria>) {
  const {
    line, isSubmitting, onClose, onSubmit, dialogRef, submitLock, affectable, bankAcc,
    isWithdrawal, counterCode, setCounterCode, desglosarIva, setDesglosarIva, multiMode,
    setMultiMode, multiRows, setMultiRows, activePreset, setIsDirty, confirmDiscard,
    setConfirmDiscard, handleSafeClose, amount, baseAmt, ivaAmt, isMultiBalanced, accountWarning, applyPreset
  } = estado;
  const { acknowledged, acknowledge } = estado;
  const evidence = estado.evidence;
  const entries = line && evidence?.entries.get(line.id);
  const needsReview = !!(entries?.length || evidence?.failed);
  const reviewKey = JSON.stringify([line?.id, entries?.map(e => [e.poliza.id, e.folio]), evidence?.failed]);
  const blocked = evidence?.checking || (needsReview && acknowledged !== reviewKey);
  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(line)}
      onClose={handleSafeClose}
      deferClose={true}
      busy={isSubmitting}
      title="Generar Póliza desde Movimiento Bancario"
      subtitle={
        line ? (
          <>
            {formatShortDate(line.fecha)} · {line.referencia} · {isWithdrawal ? 'Retiro' : 'Depósito'}{' '}
            <strong className="font-mono tabular-nums text-slate-900">{formatCurrency(amount)}</strong>
          </>
        ) : undefined
      }
      icon={<Sparkles className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      titleId="bank-line-poliza-title"
      maxWidth="lg"
      closeLabel="Cerrar diálogo"
      footer={
        line ? (
          <>
            <Button variant="secondary" onClick={handleSafeClose} disabled={isSubmitting}>
              Cancelar
            </Button>
            <Button
              type="submit"
              form="bank-line-poliza-form"
              variant="primary"
              loading={isSubmitting}
              disabled={blocked || Boolean(accountWarning) || !isMultiBalanced}
              title={
                multiMode && !isMultiBalanced
                  ? 'La suma de cargos y abonos debe cuadrar antes de generar la póliza'
                  : !counterCode
                    ? 'Selecciona una contracuenta contable'
                    : undefined
              }
              leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {isSubmitting ? 'Generando...' : 'Generar Póliza y Conciliar'}
            </Button>
          </>
        ) : undefined
      }
    >
      {line && (
        <form
          id="bank-line-poliza-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (blocked || isSubmitting || accountWarning || !isMultiBalanced || !submitLock.tryAcquire()) return;
            setConfirmDiscard(false);
            onSubmit(line.id, {
              counterAccountCode: counterCode,
              desglosarIva: multiMode ? false : desglosarIva,
              ...(multiMode ? {
                counterLines: multiRows.map(({ accountCode, side, amount, concepto }) => ({
                  accountCode, side, amount, concepto
                }))
              } : {})
            });
          }}
          className="space-y-4 text-xs"
        >
          {needsReview && evidence && <div className="space-y-2">
            <strong>Evita duplicar el asiento</strong>
            {evidence.failed ? <p role="alert">No se pudieron consultar los asientos. Revisa el CFDI en Bóveda y la póliza en Libros.</p>
              : <DetalleMovimiento id={line.id} evidence={evidence} />}
            <Checkbox label="Revisé las pólizas existentes y necesito un asiento distinto"
              checked={acknowledged === reviewKey} onChange={v => acknowledge(v ? reviewKey : '')} />
          </div>}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-700">
            <span className="font-semibold text-slate-900">Concepto bancario:</span> {line.descripcion}
          </div>
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase text-slate-600">Atajos Rápidos</span>
            <div className="flex flex-wrap gap-1.5">
              {([
                { id: 'COMISION', label: 'Comisiones c/IVA', cls: 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100' },
                { id: 'INTERES', label: 'Intereses s/IVA', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100' },
                { id: 'TRASPASO', label: 'Traspaso entre Cuentas', cls: 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200' },
                { id: 'IMPUESTOS', label: 'Pago Impuestos SAT (DyP)', cls: 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100' },
                { id: 'PPD_IVA', label: 'PPD con IVA 16% sin retenciones', cls: 'bg-indigo-50 text-indigo-900 border-indigo-200 hover:bg-indigo-100' }
              ] as const).map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  variant="secondary"
                  aria-pressed={activePreset === p.id}
                  onClick={() => applyPreset(p.id)}
                  className={activePreset === p.id ? 'ring-2 ring-blue-600 border-blue-600 bg-blue-50 text-blue-900' : p.cls}
                >
                  {p.label}
                </Button>
              ))}
            </div>
            {activePreset === 'PPD_IVA' && <p className="text-xs text-amber-900" role="status">
              Sólo para pagos sin retenciones a tasa única del 16%. Si hay retenciones, concilie el banco con el complemento de pago por UUID.
            </p>}
            {activePreset === 'IMPUESTOS' && <p className="text-xs text-amber-900" role="status">
              Separe principal, recargos y actualización. El entero de IVA requiere cotejo en el expediente fiscal.
            </p>}
          </div>
          <Checkbox
            id="bank-poliza-multi-toggle"
            checked={multiMode}
            onChange={(checked) => {
              setMultiMode(checked);
              setIsDirty(true);
            }}
            label="Dividir en múltiples contracuentas"
            containerClassName="select-none"
          />
          {accountWarning && <p role="alert" className="text-xs font-medium text-amber-900">{accountWarning}</p>}
          {multiMode ? (
            <BankLinePolizaMultiLines
              rows={multiRows}
              affectable={affectable}
              bankAmount={amount}
              isWithdrawal={isWithdrawal}
              onChange={(next) => {
                setMultiRows(next);
                setIsDirty(true);
                setConfirmDiscard(false);
              }}
            />
          ) : (
            <>
              <FormField label="Contracuenta Contable" htmlFor="bank-poliza-counter-account">
                <Select
                  id="bank-poliza-counter-account"
                  value={counterCode}
                  onChange={(e) => {
                    setCounterCode(e.target.value);
                    setIsDirty(true);
                    setConfirmDiscard(false);
                  }}
                  className="font-mono"
                >
                  <option value="">Selecciona la contracuenta</option>
                  {affectable.map((a) => (
                    <option key={a.id} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <Checkbox
                id="bank-poliza-iva-toggle"
                checked={desglosarIva}
                onChange={(checked) => {
                  setDesglosarIva(checked);
                  setIsDirty(true);
                  setConfirmDiscard(false);
                }}
                label="Desglosar IVA 16% automáticamente"
                containerClassName="select-none"
              />
            </>
          )}
          {!multiMode && (
            <BankLineSinglePreviewTable
              isWithdrawal={isWithdrawal}
              counterCode={counterCode}
              bankCode={bankAcc?.code ?? '102-01'}
              baseAmt={baseAmt}
              ivaAmt={ivaAmt}
              amount={amount}
              desglosarIva={desglosarIva}
            />
          )}
          {confirmDiscard && (
            <InlineConfirm
              tone="warning"
              message="¿Descartar cambios en la selección de contracuenta?"
              cancelLabel="Seguir editando"
              confirmLabel="Descartar"
              onCancel={() => setConfirmDiscard(false)}
              onConfirm={() => { setConfirmDiscard(false); setIsDirty(false); onClose(); }}
              className="w-full justify-between"
            />
          )}
        </form>
      )}
    </ModalShell>
  );
}
