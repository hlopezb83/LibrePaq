import { pilot2027 } from '../../shared/pilot2027';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { resolveDofMonthlyFallback } from '../../lib/dof-rates';
import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';
import { FOREIGN_PRESET_VALUES, resolveBlurDecimalValue, type ForeignReceiptPreset } from './cfdiSimulatorHelpers';
import type { useCapturaExtranjero } from './useCapturaExtranjero';

export function useMonedaExtranjera(datos: ReturnType<typeof useCapturaExtranjero>) {
  const {
    currentYear, currentPeriod, setMode, setNumFactExtState, setTaxIdState, country,
    setCountry, setCounterpartyNameState, setConceptoState, moneda, setMoneda, tipoCambio,
    setTipoCambio, dofRateInfo, subtotal, setSubtotal, ivaTrasladado, setIvaTrasladado,
    tipoCambioDraft, setTipoCambioDraft, subtotalDraft, setSubtotalDraft, ivaDraft,
    setIvaDraft, setDeductiblePct, setMetodoPago, fecha, setFechaState, setFieldErrors,
    userEditedTcRef, clearFieldError
  } = datos;

  const applyPreset = (preset: ForeignReceiptPreset) => {
    const p = FOREIGN_PRESET_VALUES[preset];
    userEditedTcRef.current = false;
    setFechaState(getDefaultDateForPeriod(currentYear, currentPeriod));
    setTipoCambioDraft(null);
    setSubtotalDraft(null);
    setIvaDraft(null);
    setFieldErrors({});
    setMode(p.mode);
    setNumFactExtState(p.numFactExt);
    setTaxIdState(p.taxId);
    setCountry(p.country);
    setCounterpartyNameState(p.counterpartyName);
    setConceptoState(p.concepto);
    setMoneda(p.moneda);
    setTipoCambio(p.tipoCambio);
    setSubtotal(p.subtotal);
    setIvaTrasladado(p.ivaTrasladado);
    setDeductiblePct(p.deductiblePct);
    setMetodoPago('PUE');
  };

  const handleModeChange = (nextMode: ForeignNoCfdiMode) => {
    setMode(nextMode);
    setTipoCambioDraft(null);
    setIvaDraft(null);
    setFieldErrors({});
    if (nextMode === 'GASTO_SIN_CFDI') {
      userEditedTcRef.current = false;
      setMoneda('MXN');
      setTipoCambio(1);
      setCountry('MEX');
      setIvaTrasladado(0);
      setDeductiblePct(0);
    } else {
      if (moneda === 'MXN') {
        userEditedTcRef.current = false;
        setMoneda('USD');
        setTipoCambio(dofRateInfo?.rate ?? resolveDofMonthlyFallback(fecha).rate);
      }
      if (country === 'MEX') setCountry(pilot2027 ? '' : 'USA');
      setDeductiblePct(100);
    }
  };

  const handleMonedaChange = (cur: string) => {
    setMoneda(cur);
    setTipoCambioDraft(null);
    clearFieldError('tipoCambio');
    if (cur === 'MXN') {
      setTipoCambio(1);
    } else if (cur === 'USD') {
      userEditedTcRef.current = false;
      setTipoCambio(dofRateInfo?.rate ?? resolveDofMonthlyFallback(fecha).rate);
    } else if (tipoCambio <= 1) {
      setTipoCambio(20.0);
    }
  };

  const applyDofRate = () => {
    if (!dofRateInfo) return;
    userEditedTcRef.current = false;
    setTipoCambioDraft(null);
    setTipoCambio(dofRateInfo.rate);
    clearFieldError('tipoCambio');
  };

  const handleDecimalChange = (field: 'tc' | 'subtotal' | 'iva', raw: string) => {
    const maxDec = field === 'tc' ? 4 : 2;
    const sanitized = sanitizeDecimalInput(raw, maxDec);
    const parsed = parseDecimalDraft(sanitized, maxDec);
    if (field === 'tc') {
      userEditedTcRef.current = true;
      setTipoCambioDraft(sanitized);
      setTipoCambio(parsed);
      if (parsed > 0) clearFieldError('tipoCambio');
    } else if (field === 'subtotal') {
      setSubtotalDraft(sanitized);
      setSubtotal(parsed);
      if (parsed > 0) clearFieldError('subtotal');
    } else {
      setIvaDraft(sanitized);
      setIvaTrasladado(parsed);
      if (parsed >= 0) clearFieldError('ivaTrasladado');
    }
  };

  const handleDecimalBlur = (field: 'tc' | 'subtotal' | 'iva') => {
    const maxDec = field === 'tc' ? 4 : 2;
    if (field === 'tc') {
      if (tipoCambioDraft === null) return;
      const nextVal = resolveBlurDecimalValue(tipoCambio, tipoCambioDraft, maxDec);
      setTipoCambioDraft(null);
      setTipoCambio(nextVal);
      if (moneda !== 'MXN' && !(nextVal > 0)) {
        setFieldErrors((prev) => ({ ...prev, tipoCambio: 'Captura un tipo de cambio mayor a 0.' }));
      }
    } else if (field === 'subtotal') {
      if (subtotalDraft === null) return;
      const nextVal = resolveBlurDecimalValue(subtotal, subtotalDraft, maxDec);
      setSubtotalDraft(null);
      setSubtotal(nextVal);
    } else {
      if (ivaDraft === null) return;
      const nextVal = resolveBlurDecimalValue(ivaTrasladado, ivaDraft, maxDec);
      setIvaDraft(null);
      setIvaTrasladado(nextVal);
    }
  };

  return {
    applyPreset, handleModeChange, handleMonedaChange, applyDofRate, handleDecimalChange,
    handleDecimalBlur
  };
}
