import React, { useEffect, useState } from 'react';
import { Globe2, Receipt } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, ModalShell, Select, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-constants';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import type { ForeignNoCfdiMode, ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import type { Company } from '../../shared/types';
import { CfdiSimulatorAmountsSection } from './CfdiSimulatorAmountsSection';
import { FOREIGN_COUNTRIES } from './cfdiSimulatorHelpers';
import { CfdiSimulatorHeader } from './CfdiSimulatorHeader';
import { useCfdiSimulatorForm } from './useCfdiSimulatorForm';

export interface CfdiSimulatorModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  activeCompany?: Company | null;
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  onClose: () => void;
  onSubmit: (payload: ForeignNoCfdiPayload) => void;
  isPending: boolean;
}

const DEDUCTIBLE_LABELS: Record<number, string> = {
  100: '100% deducible',
  50: '50% deducible',
  0: 'No deducible (0%)'
};

const MODE_OPTIONS: ReadonlyArray<{ value: ForeignNoCfdiMode; title: string; desc: string }> = [
  { value: 'EXTRANJERO', title: 'Comprobante Extranjero', desc: 'Factura del exterior · DIOT Tipo 05 (sin UUID SAT)' },
  { value: 'GASTO_SIN_CFDI', title: 'Gasto Sin CFDI (Nacional)', desc: 'Ticket, vale o caja chica en MXN sin factura fiscal' }
];

export function CfdiSimulatorModal({
  dialogRef, isOpen, activeCompany, activeCompanyId, currentYear, currentPeriod, onClose, onSubmit, isPending
}: CfdiSimulatorModalProps) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const {
    mode, handleModeChange, numFactExt, setNumFactExt, taxId, setTaxId,
    country, setCountry, counterpartyName, setCounterpartyName, concepto, setConcepto,
    moneda, handleMonedaChange, tipoCambio, tipoCambioDisplay,
    dofRateInfo, applyDofRate,
    subtotal, subtotalDisplay, ivaTrasladado, ivaDisplay,
    handleDecimalChange, handleDecimalBlur, deductiblePct, setDeductiblePct,
    metodoPago, setMetodoPago, fecha, setFecha,
    fieldErrors, derivedPeriod, isDirty, resetForm, applyPreset, handleSubmit
  } = useCfdiSimulatorForm({ activeCompanyId, currentYear, currentPeriod, isOpen, onSubmit });

  useEffect(() => {
    if (!isOpen) {
      setConfirmDiscard(false);
      resetForm();
    }
  }, [isOpen, resetForm]);

  const forceClose = () => { setConfirmDiscard(false); resetForm(); onClose(); };
  const handleRequestClose = () => {
    if (isPending) return;
    if (isDirty) { setConfirmDiscard((prev) => !prev); return; }
    forceClose();
  };

  const isForeign = mode === 'EXTRANJERO';
  const showDemoPresets = isGuestDemoMode() || isSandboxDemoCompany(activeCompany);
  const activePeriodLabel = `P${String(currentPeriod).padStart(2, '0')}/${currentYear}`;
  const effectiveTc = !isForeign || moneda === 'MXN' ? 1 : Math.max(0.0001, tipoCambio || 0);
  const totalOrig = subtotal + (isForeign ? ivaTrasladado : 0);
  const totalMxn = totalOrig * (effectiveTc > 0 ? effectiveTc : 0);

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleRequestClose}
      deferClose={isDirty}
      maxWidth="3xl"
      titleId="modal-sim-cfdi-title"
      icon={isForeign ? <Globe2 className="w-5 h-5" aria-hidden="true" /> : <Receipt className="w-5 h-5" aria-hidden="true" />}
      iconTone={isForeign ? 'blue' : 'amber'}
      title="Registro de Comprobante Extranjero / Gastos Sin CFDI"
      subtitle={
        <span className="inline-flex items-center gap-2 flex-wrap">
          <StatusBadge tone={derivedPeriod.isDifferentFromActive ? 'amber' : 'blue'} shape="tag">
            {derivedPeriod.isDifferentFromActive
              ? `Afectará ${derivedPeriod.label} · activo ${activePeriodLabel}`
              : `Periodo ${derivedPeriod.label}`}
          </StatusBadge>
          <span className="text-slate-600">Sin timbre UUID del SAT · DIOT Tipo 05 / Anexo 24</span>
        </span>
      }
      busy={isPending}
      bodyClassName="space-y-4 scrollable-panel"
      footer={
        <>
          <Button type="button" variant="secondary" size="md" disabled={isPending} onClick={handleRequestClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form="cfdi-foreign-form"
            variant="primary"
            size="md"
            loading={isPending}
            leftIcon={isForeign ? <Globe2 className="w-4 h-4" aria-hidden="true" /> : <Receipt className="w-4 h-4" aria-hidden="true" />}
          >
            {isPending ? 'Registrando...' : 'Registrar en Bóveda'}
          </Button>
        </>
      }
    >
      {confirmDiscard && (
        <AlertBanner
          tone="warning"
          action={
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmDiscard(false)}>
                Seguir editando
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={forceClose}>
                Descartar y cerrar
              </Button>
            </div>
          }
        >
          <span className="font-semibold">Tienes datos capturados sin guardar. ¿Deseas descartarlos y cerrar?</span>
        </AlertBanner>
      )}

      {showDemoPresets && <CfdiSimulatorHeader onApplyPreset={applyPreset} />}

      <form id="cfdi-foreign-form" method="post" noValidate onSubmit={handleSubmit} className="space-y-4">
        <fieldset>
          <legend className="sr-only">Tipo de Registro</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {MODE_OPTIONS.map((opt) => {
              const selected = mode === opt.value;
              return (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-blue-600/30 ${
                    selected ? 'border-blue-600 bg-blue-50/70 text-slate-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="foreign-mode"
                    value={opt.value}
                    checked={selected}
                    onChange={() => handleModeChange(opt.value)}
                    className="mt-0.5 accent-blue-700"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold leading-tight">{opt.title}</span>
                    <span className="block text-[11px] text-slate-600 mt-0.5">{opt.desc}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
          <FormField
            label="Folio / Número de Comprobante"
            htmlFor="foreign-folio"
            required
            error={fieldErrors.numFactExt}
            className="sm:col-span-4"
          >
            <Input
              id="foreign-folio"
              name="numFactExt"
              type="text"
              required
              value={numFactExt}
              onChange={(e) => setNumFactExt(e.target.value)}
              placeholder={isForeign ? 'Ej. INV-2026-1042' : 'Ej. VALE-001'}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={fieldErrors.numFactExt ? 'true' : 'false'}
              aria-describedby={fieldErrors.numFactExt ? 'foreign-folio-error' : undefined}
              className="font-mono"
            />
          </FormField>

          <FormField
            label="Fecha"
            htmlFor="foreign-fecha"
            required
            error={fieldErrors.fecha}
            hint={derivedPeriod.isDifferentFromActive ? `Se registrará en ${derivedPeriod.label} (activo: ${activePeriodLabel}).` : undefined}
            className="sm:col-span-4"
          >
            <Input
              id="foreign-fecha"
              name="fecha"
              type="date"
              required
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              aria-invalid={fieldErrors.fecha ? 'true' : 'false'}
              aria-describedby={fieldErrors.fecha ? 'foreign-fecha-error' : derivedPeriod.isDifferentFromActive ? 'foreign-fecha-hint' : undefined}
              className="font-mono"
            />
          </FormField>

          <FormField label="Método de Pago" htmlFor="foreign-metodo" className="sm:col-span-4">
            <Select id="foreign-metodo" name="metodoPago" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value as 'PUE' | 'PPD')}>
              <option value="PUE">PUE - Pagado de Contado</option>
              <option value="PPD">PPD - Crédito / Por Pagar</option>
            </Select>
          </FormField>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
          <FormField
            label={isForeign ? 'Proveedor / Emisor Extranjero' : 'Proveedor / Establecimiento'}
            htmlFor="foreign-nombre"
            required
            error={fieldErrors.counterpartyName}
            className={isForeign ? 'sm:col-span-6' : 'sm:col-span-8'}
          >
            <Input
              id="foreign-nombre"
              name="counterpartyName"
              type="text"
              required
              value={counterpartyName}
              onChange={(e) => setCounterpartyName(e.target.value)}
              placeholder={isForeign ? 'Nombre o razón social del proveedor extranjero' : 'Nombre del proveedor o caja chica'}
              aria-invalid={fieldErrors.counterpartyName ? 'true' : 'false'}
              aria-describedby={fieldErrors.counterpartyName ? 'foreign-nombre-error' : undefined}
            />
          </FormField>

          {isForeign && (
            <FormField label="País (ISO-3)" htmlFor="foreign-country" required className="sm:col-span-3">
              <Select id="foreign-country" name="country" value={country} onChange={(e) => setCountry(e.target.value)}>
                {FOREIGN_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>{c.label}</option>
                ))}
              </Select>
            </FormField>
          )}

          <FormField
            label={isForeign ? 'Tax ID / ID Fiscal' : 'Referencia / RFC'}
            htmlFor="foreign-taxid"
            required={isForeign}
            error={fieldErrors.taxId}
            className={isForeign ? 'sm:col-span-3' : 'sm:col-span-4'}
          >
            <Input
              id="foreign-taxid"
              name="taxId"
              type="text"
              required={isForeign}
              value={taxId}
              onChange={(e) => setTaxId(e.target.value.toUpperCase())}
              placeholder={isForeign ? 'Ej. US-91-2345678' : 'Opcional (RFC o folio)'}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={fieldErrors.taxId ? 'true' : 'false'}
              aria-describedby={fieldErrors.taxId ? 'foreign-taxid-error' : undefined}
              className="font-mono uppercase"
            />
          </FormField>

          <FormField label="Concepto de Operación" htmlFor="foreign-concepto" required error={fieldErrors.concepto} className="sm:col-span-12">
            <Input
              id="foreign-concepto"
              name="concepto"
              type="text"
              required
              value={concepto}
              onChange={(e) => setConcepto(e.target.value)}
              placeholder="Descripción del bien o servicio adquirido"
              aria-invalid={fieldErrors.concepto ? 'true' : 'false'}
              aria-describedby={fieldErrors.concepto ? 'foreign-concepto-error' : undefined}
            />
          </FormField>
        </div>

        <CfdiSimulatorAmountsSection
          mode={mode}
          moneda={moneda}
          onMonedaChange={handleMonedaChange}
          tipoCambio={tipoCambio}
          tipoCambioDisplay={tipoCambioDisplay}
          dofRateInfo={dofRateInfo}
          onApplyDofRate={applyDofRate}
          subtotalDisplay={subtotalDisplay}
          ivaDisplay={ivaDisplay}
          deductiblePct={deductiblePct}
          onDeductiblePctChange={setDeductiblePct}
          onDecimalChange={handleDecimalChange}
          onDecimalBlur={handleDecimalBlur}
          fieldErrors={fieldErrors}
        />

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              {isForeign && moneda !== 'MXN' ? `Importe en ${moneda}` : 'Tratamiento Fiscal'}
            </span>
            <span className="block text-xs font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
              {isForeign && moneda !== 'MXN'
                ? (!Number.isFinite(Number(tipoCambio)) || Number(tipoCambio) <= 0
                    ? 'Tipo de cambio requerido (> 0)'
                    : `${totalOrig.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda} · TC ${effectiveTc.toFixed(4)}`)
                : DEDUCTIBLE_LABELS[deductiblePct] ?? `${deductiblePct}% deducible`}
            </span>
          </div>
          <div className="sm:text-right">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              {isForeign && moneda !== 'MXN' ? 'Equivalente MXN' : 'Total MXN'}
            </span>
            <strong className="block text-sm font-mono font-bold text-blue-800 tabular-nums mt-0.5">
              {isForeign && moneda !== 'MXN' && (!Number.isFinite(Number(tipoCambio)) || Number(tipoCambio) <= 0)
                ? formatCurrency(0)
                : formatCurrency(totalMxn)}
            </strong>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}
