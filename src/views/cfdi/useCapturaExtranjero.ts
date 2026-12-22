import { pilot2027 } from '../../shared/pilot2027';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { apiClient } from '../../lib/api-client';
import { resolveDofMonthlyFallback, type DofRateLookupResult } from '../../lib/dof-rates';
import type { ForeignNoCfdiMode, ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { type SimulatorErrorField, type SimulatorFieldErrors } from './cfdiSimulatorHelpers';

export interface UseCfdiSimulatorFormProps {
  requiresReview?: boolean;
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  isOpen?: boolean;
  onSubmit: (payload: ForeignNoCfdiPayload) => void;
}

export function consultarDofCaptura(
  lookup: Promise<DofRateLookupResult>,
  edited: { readonly current: boolean },
  showReference: (reference: DofRateLookupResult) => void,
  applyRate: (rate: number) => void
) {
  let cancelled = false;
  void lookup.then(result => {
    if (cancelled) return;
    showReference(result);
    if (!edited.current) applyRate(result.rate);
  });
  return () => { cancelled = true; };
}

export function useCapturaExtranjero({
  requiresReview = pilot2027,
  activeCompanyId,
  currentYear,
  currentPeriod,
  isOpen = true,
  onSubmit
}: UseCfdiSimulatorFormProps, client: Pick<typeof apiClient, 'fetchDofUsdRateForDate'> = apiClient) {
  const defaultFecha = getDefaultDateForPeriod(currentYear, currentPeriod);
  const [mode, setMode] = useState<ForeignNoCfdiMode>('EXTRANJERO');
  const [numFactExt, setNumFactExtState] = useState('');
  const [taxId, setTaxIdState] = useState('');
  const [country, setCountry] = useState(requiresReview ? '' : 'USA');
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
    setCountry(requiresReview ? '' : 'USA');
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
  }, [currentYear, currentPeriod, requiresReview]);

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
    return consultarDofCaptura(client.fetchDofUsdRateForDate(fecha), userEditedTcRef, setDofRateInfo, rate => {
      setTipoCambioDraft(null);
      setTipoCambio(rate);
      clearFieldError('tipoCambio');
    });
  }, [isOpen, mode, moneda, fecha, clearFieldError, client]);

  return {
    requiresReview, activeCompanyId, currentYear, currentPeriod, onSubmit, defaultFecha, mode, setMode,
    numFactExt, setNumFactExtState, taxId, setTaxIdState, country, setCountry,
    counterpartyName, setCounterpartyNameState, concepto, setConceptoState, moneda, setMoneda,
    tipoCambio, setTipoCambio, dofRateInfo, subtotal, setSubtotal, ivaTrasladado,
    setIvaTrasladado, tipoCambioDraft, setTipoCambioDraft, subtotalDraft, setSubtotalDraft,
    ivaDraft, setIvaDraft, deductiblePct, setDeductiblePct, metodoPago, setMetodoPago, fecha,
    setFechaState, fieldErrors, setFieldErrors, userEditedTcRef, clearFieldError,
    setNumFactExt, setTaxId, setCounterpartyName, setConcepto, setFecha, resetForm
  };
}
