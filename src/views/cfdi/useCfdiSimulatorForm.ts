import { deriveReceiptPeriod, SIMULATOR_FIELD_IDS, SIMULATOR_FIELD_ORDER, validateSimulatorForm } from './cfdiSimulatorHelpers';
import { useCapturaExtranjero, type UseCfdiSimulatorFormProps } from './useCapturaExtranjero';
export type { ForeignReceiptPreset } from './cfdiSimulatorHelpers';
export type { UseCfdiSimulatorFormProps };
import { useMonedaExtranjera } from './useMonedaExtranjera';

export function useCfdiSimulatorForm(params: UseCfdiSimulatorFormProps) {
  const datos = useCapturaExtranjero(params);
  const pilot2027 = datos.requiresReview;
  const {
    activeCompanyId, currentYear, currentPeriod, onSubmit, defaultFecha, mode, numFactExt,
    taxId, country, setCountry, counterpartyName, concepto, moneda, setMoneda, tipoCambio,
    setTipoCambio, dofRateInfo, subtotal, ivaTrasladado, tipoCambioDraft, subtotalDraft,
    ivaDraft, deductiblePct, setDeductiblePct, metodoPago, setMetodoPago, fecha, fieldErrors,
    setFieldErrors, setNumFactExt, setTaxId, setCounterpartyName, setConcepto, setFecha,
    resetForm
  } = datos;
  const {
    applyPreset, handleModeChange, handleMonedaChange, applyDofRate, handleDecimalChange,
    handleDecimalBlur
  } = useMonedaExtranjera(datos);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateSimulatorForm({
      mode,
      numFactExt,
      fecha,
      taxId,
      counterpartyName,
      concepto,
      moneda,
      tipoCambio,
      subtotal,
      ivaTrasladado
    });
    if (pilot2027 && mode==='EXTRANJERO' && !/^[A-Z]{3}$/.test(country.trim().toUpperCase())) {
      errors.taxId = 'Selecciona el país del proveedor extranjero.';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const firstErrorField = SIMULATOR_FIELD_ORDER.find((key) => Boolean(errors[key]));
      if (firstErrorField && typeof document !== 'undefined') {
        document.getElementById(SIMULATOR_FIELD_IDS[firstErrorField])?.focus();
      }
      return;
    }
    setFieldErrors({});
    const isForeign = mode === 'EXTRANJERO';
    const effectiveCur = isForeign ? moneda.trim().toUpperCase() || 'USD' : 'MXN';
    const effectiveTc = effectiveCur === 'MXN' ? 1 : Math.max(0.0001, Number(tipoCambio || 1));
    const effectiveIva = isForeign ? Number(ivaTrasladado || 0) : 0;
    const effectiveCountry = isForeign ? country.trim().toUpperCase() || (pilot2027?'':'USA') : 'MEX';
    const trimmedTaxId = taxId.trim().toUpperCase();
    const isMexicanRfc = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(trimmedTaxId);
    const counterpartyRfc = isForeign ? 'XEXX010101000' : isMexicanRfc ? trimmedTaxId : 'XAXX010101000';

    onSubmit({
      companyId: activeCompanyId,
      isForeignNoCfdi: true,
      mode,
      direction: 'RECIBIDO',
      numFactExt: numFactExt.trim(),
      taxId: trimmedTaxId || undefined,
      country: effectiveCountry,
      counterpartyRfc,
      counterpartyName: counterpartyName.trim(),
      conceptoPrincipal: concepto.trim(),
      moneda: effectiveCur,
      tipoCambio: effectiveTc,
      subtotal: Number(subtotal || 0),
      ivaTrasladado: effectiveIva,
      isrRetenido: 0,
      ivaRetenido: 0,
      metodoPago,
      formaPago: '03',
      fecha: fecha || defaultFecha,
      deductiblePct: pilot2027 ? undefined : deductiblePct,
      tipoOperacionDiot: '85'
    });
  };

  const derivedPeriod = deriveReceiptPeriod(fecha, currentYear, currentPeriod);
  const isDirty = Boolean(
    numFactExt.trim() ||
      taxId.trim() ||
      counterpartyName.trim() ||
      concepto.trim() ||
      subtotal > 0 ||
      ivaTrasladado > 0 ||
      (fecha && fecha !== defaultFecha)
  );

  const tipoCambioDisplay =
    moneda === 'MXN' ? '1.0000' : tipoCambioDraft !== null ? tipoCambioDraft : tipoCambio > 0 ? tipoCambio.toFixed(4) : '';
  const subtotalDisplay =
    subtotalDraft !== null ? subtotalDraft : subtotal > 0 ? subtotal.toFixed(2) : '';
  const ivaDisplay =
    ivaDraft !== null ? ivaDraft : ivaTrasladado > 0 ? ivaTrasladado.toFixed(2) : '';

  return {
    requiresReview: pilot2027, mode, handleModeChange, numFactExt, setNumFactExt, taxId, setTaxId,
    country, setCountry, counterpartyName, setCounterpartyName, concepto, setConcepto,
    moneda, setMoneda, handleMonedaChange, tipoCambio, setTipoCambio, tipoCambioDisplay,
    dofRateInfo, applyDofRate,
    subtotal, subtotalDisplay, ivaTrasladado, ivaDisplay,
    handleDecimalChange, handleDecimalBlur, deductiblePct, setDeductiblePct,
    metodoPago, setMetodoPago, fecha, setFecha,
    fieldErrors, derivedPeriod, isDirty, resetForm, applyPreset, handleSubmit
  };
}
