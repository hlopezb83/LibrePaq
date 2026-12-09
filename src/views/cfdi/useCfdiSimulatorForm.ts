import { useCallback, useEffect, useRef, useState } from 'react';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { apiClient } from '../../lib/api-client';
import { resolveDofMonthlyFallback, type DofRateLookupResult } from '../../lib/dof-rates';
import type { ForeignNoCfdiMode, ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import {
  deriveReceiptPeriod,
  FOREIGN_PRESET_VALUES,
  resolveBlurDecimalValue,
  SIMULATOR_FIELD_IDS,
  SIMULATOR_FIELD_ORDER,
  validateSimulatorForm,
  type ForeignReceiptPreset,
  type SimulatorErrorField,
  type SimulatorFieldErrors
} from './cfdiSimulatorHelpers';

export type { ForeignReceiptPreset };

export interface UseCfdiSimulatorFormProps {
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  isOpen?: boolean;
  onSubmit: (payload: ForeignNoCfdiPayload) => void;
}

export function useCfdiSimulatorForm({
  activeCompanyId,
  currentYear,
  currentPeriod,
  isOpen = true,
  onSubmit
}: UseCfdiSimulatorFormProps) {
  const defaultFecha = getDefaultDateForPeriod(currentYear, currentPeriod);
  const [mode, setMode] = useState<ForeignNoCfdiMode>('EXTRANJERO');
  const [numFactExt, setNumFactExtState] = useState('');
  const [taxId, setTaxIdState] = useState('');
  const [country, setCountry] = useState('USA');
  const [counterpartyName, setCounterpartyNameState] = useState('');
  const [concepto, setConceptoState] = useState('');
  const [moneda, setMoneda] = useState('USD');
  const [tipoCambio, setTipoCambio] = useState(() => resolveDofMonthlyFallback(defaultFecha).rate);
  const [dofRateInfo, setDofRateInfo] = useState<DofRateLookupResult | null>(() =>
    resolveDofMonthlyFallback(defaultFecha)
  );
  const [subtotal, setSubtotal] = useState(0);
  const [ivaTrasladado, setIvaTrasladado] = useState(0);
  const [tipoCambioDraft, setTipoCambioDraft] = useState<string | null>(null);
  const [subtotalDraft, setSubtotalDraft] = useState<string | null>(null);
  const [ivaDraft, setIvaDraft] = useState<string | null>(null);
  const [deductiblePct, setDeductiblePct] = useState(100);
  const [metodoPago, setMetodoPago] = useState<'PUE' | 'PPD'>('PUE');
  const [fecha, setFechaState] = useState(defaultFecha);
  const [fieldErrors, setFieldErrors] = useState<SimulatorFieldErrors>({});
  const wasOpenRef = useRef(false);
  const userEditedTcRef = useRef(false);

  const clearFieldError = useCallback((field: SimulatorErrorField) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const setNumFactExt = (value: string) => {
    setNumFactExtState(value);
    if (value.trim()) clearFieldError('numFactExt');
  };

  const setTaxId = (value: string) => {
    setTaxIdState(value);
    if (value.trim()) clearFieldError('taxId');
  };

  const setCounterpartyName = (value: string) => {
    setCounterpartyNameState(value);
    if (value.trim()) clearFieldError('counterpartyName');
  };

  const setConcepto = (value: string) => {
    setConceptoState(value);
    if (value.trim()) clearFieldError('concepto');
  };

  const setFecha = (value: string) => {
    setFechaState(value);
    if (value) clearFieldError('fecha');
  };

  const resetForm = useCallback(() => {
    setMode('EXTRANJERO');
    setNumFactExtState('');
    setTaxIdState('');
    setCountry('USA');
    setCounterpartyNameState('');
    setConceptoState('');
    const nextFecha = getDefaultDateForPeriod(currentYear, currentPeriod);
    const fallbackDof = resolveDofMonthlyFallback(nextFecha);
    userEditedTcRef.current = false;
    setMoneda('USD');
    setTipoCambio(fallbackDof.rate);
    setDofRateInfo(fallbackDof);
    setSubtotal(0);
    setIvaTrasladado(0);
    setTipoCambioDraft(null);
    setSubtotalDraft(null);
    setIvaDraft(null);
    setDeductiblePct(100);
    setMetodoPago('PUE');
    setFechaState(nextFecha);
    setFieldErrors({});
  }, [currentYear, currentPeriod]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      userEditedTcRef.current = false;
      setFechaState(getDefaultDateForPeriod(currentYear, currentPeriod));
    }
    wasOpenRef.current = isOpen;
  }, [currentYear, currentPeriod, isOpen]);

  useEffect(() => {
    if (!isOpen || mode !== 'EXTRANJERO' || moneda !== 'USD') {
      if (moneda !== 'USD') setDofRateInfo(null);
      return;
    }
    let cancelled = false;
    void apiClient.fetchDofUsdRateForDate(fecha).then((res) => {
      if (cancelled) return;
      setDofRateInfo(res);
      if (!userEditedTcRef.current) {
        setTipoCambioDraft(null);
        setTipoCambio(res.rate);
        clearFieldError('tipoCambio');
      }
    });
    return () => { cancelled = true; };
  }, [isOpen, mode, moneda, fecha, clearFieldError]);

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
      if (country === 'MEX') setCountry('USA');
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
    const effectiveCountry = isForeign ? country.trim().toUpperCase() || 'USA' : 'MEX';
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
      deductiblePct,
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
    mode, handleModeChange, numFactExt, setNumFactExt, taxId, setTaxId,
    country, setCountry, counterpartyName, setCounterpartyName, concepto, setConcepto,
    moneda, setMoneda, handleMonedaChange, tipoCambio, setTipoCambio, tipoCambioDisplay,
    dofRateInfo, applyDofRate,
    subtotal, subtotalDisplay, ivaTrasladado, ivaDisplay,
    handleDecimalChange, handleDecimalBlur, deductiblePct, setDeductiblePct,
    metodoPago, setMetodoPago, fecha, setFecha,
    fieldErrors, derivedPeriod, isDirty, resetForm, applyPreset, handleSubmit
  };
}
