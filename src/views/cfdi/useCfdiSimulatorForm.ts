import { useCallback, useEffect, useState } from 'react';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import type { ForeignNoCfdiMode, ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';

export type ForeignReceiptPreset = 'FOREIGN_USD' | 'FOREIGN_EUR' | 'NO_CFDI';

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
  const [mode, setMode] = useState<ForeignNoCfdiMode>('EXTRANJERO');
  const [numFactExt, setNumFactExt] = useState('');
  const [taxId, setTaxId] = useState('');
  const [country, setCountry] = useState('USA');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [concepto, setConcepto] = useState('');
  const [moneda, setMoneda] = useState('USD');
  const [tipoCambio, setTipoCambio] = useState(20.0);
  const [subtotal, setSubtotal] = useState(0);
  const [ivaTrasladado, setIvaTrasladado] = useState(0);
  const [tipoCambioDraft, setTipoCambioDraft] = useState<string | null>(null);
  const [subtotalDraft, setSubtotalDraft] = useState<string | null>(null);
  const [ivaDraft, setIvaDraft] = useState<string | null>(null);
  const [deductiblePct, setDeductiblePct] = useState(100);
  const [metodoPago, setMetodoPago] = useState<'PUE' | 'PPD'>('PUE');
  const [fecha, setFecha] = useState(() => getDefaultDateForPeriod(currentYear, currentPeriod));
  const [formError, setFormError] = useState<string | null>(null);

  const resetForm = useCallback(() => {
    setMode('EXTRANJERO');
    setNumFactExt('');
    setTaxId('');
    setCountry('USA');
    setCounterpartyName('');
    setConcepto('');
    setMoneda('USD');
    setTipoCambio(20.0);
    setSubtotal(0);
    setIvaTrasladado(0);
    setTipoCambioDraft(null);
    setSubtotalDraft(null);
    setIvaDraft(null);
    setDeductiblePct(100);
    setMetodoPago('PUE');
    setFecha(getDefaultDateForPeriod(currentYear, currentPeriod));
    setFormError(null);
  }, [currentYear, currentPeriod]);

  useEffect(() => {
    if (isOpen) {
      setFecha(getDefaultDateForPeriod(currentYear, currentPeriod));
    }
  }, [currentYear, currentPeriod, isOpen]);

  const applyPreset = (preset: ForeignReceiptPreset) => {
    setFecha(getDefaultDateForPeriod(currentYear, currentPeriod));
    setTipoCambioDraft(null);
    setSubtotalDraft(null);
    setIvaDraft(null);
    setFormError(null);
    if (preset === 'FOREIGN_USD') {
      setMode('EXTRANJERO');
      setNumFactExt('INV-2026-1042');
      setTaxId('US-91-2345678');
      setCountry('USA');
      setCounterpartyName('Amazon Web Services, Inc.');
      setConcepto('Servicios de Infraestructura Cloud (Regla 2.7.1.14 RMF)');
      setMoneda('USD');
      setTipoCambio(20.0);
      setSubtotal(250);
      setIvaTrasladado(0);
      setDeductiblePct(100);
      setMetodoPago('PUE');
    } else if (preset === 'FOREIGN_EUR') {
      setMode('EXTRANJERO');
      setNumFactExt('EU-2026-8831');
      setTaxId('ESB12345678');
      setCountry('ESP');
      setCounterpartyName('Consultoría Tecnológica Europa S.L.');
      setConcepto('Licenciamiento SaaS Internacional');
      setMoneda('EUR');
      setTipoCambio(21.5);
      setSubtotal(500);
      setIvaTrasladado(0);
      setDeductiblePct(100);
      setMetodoPago('PUE');
    } else {
      setMode('GASTO_SIN_CFDI');
      setNumFactExt('VALE-001');
      setTaxId('');
      setCountry('MEX');
      setCounterpartyName('Gastos Menores / Caja Chica Sin CFDI');
      setConcepto('Gasto operativo sin comprobante fiscal (Art. 28 LISR)');
      setMoneda('MXN');
      setTipoCambio(1);
      setSubtotal(500);
      setIvaTrasladado(0);
      setDeductiblePct(0);
      setMetodoPago('PUE');
    }
  };

  const handleModeChange = (nextMode: ForeignNoCfdiMode) => {
    setMode(nextMode);
    setTipoCambioDraft(null);
    setFormError(null);
    if (nextMode === 'GASTO_SIN_CFDI') {
      setMoneda('MXN');
      setTipoCambio(1);
      setCountry('MEX');
      setDeductiblePct(0);
    } else {
      if (moneda === 'MXN') {
        setMoneda('USD');
        setTipoCambio(20.0);
      }
      if (country === 'MEX') setCountry('USA');
      setDeductiblePct(100);
    }
  };

  const handleMonedaChange = (cur: string) => {
    setMoneda(cur);
    setTipoCambioDraft(null);
    if (cur === 'MXN') setTipoCambio(1);
    else if (tipoCambio <= 1) setTipoCambio(20.0);
  };

  const handleDecimalChange = (field: 'tc' | 'subtotal' | 'iva', raw: string) => {
    const maxDec = field === 'tc' ? 4 : 2;
    const sanitized = sanitizeDecimalInput(raw, maxDec);
    const parsed = parseDecimalDraft(sanitized, maxDec);
    if (field === 'tc') {
      setTipoCambioDraft(sanitized);
      setTipoCambio(parsed);
    } else if (field === 'subtotal') {
      setSubtotalDraft(sanitized);
      setSubtotal(parsed);
      if (parsed > 0) setFormError(null);
    } else {
      setIvaDraft(sanitized);
      setIvaTrasladado(parsed);
    }
  };

  const handleDecimalBlur = (field: 'tc' | 'subtotal' | 'iva') => {
    const maxDec = field === 'tc' ? 4 : 2;
    const draft = field === 'tc' ? tipoCambioDraft : field === 'subtotal' ? subtotalDraft : ivaDraft;
    const formatted = draft !== null ? formatDecimalOnBlur(draft, maxDec) : '';
    const parsed = parseDecimalDraft(formatted, maxDec);
    if (field === 'tc') {
      setTipoCambioDraft(null);
      setTipoCambio(parsed > 0 ? parsed : 1);
    } else if (field === 'subtotal') {
      setSubtotalDraft(null);
      setSubtotal(parsed);
    } else {
      setIvaDraft(null);
      setIvaTrasladado(parsed);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(subtotal > 0)) {
      setFormError('El subtotal debe ser mayor a $0.00.');
      return;
    }
    setFormError(null);
    const effectiveCur = moneda.trim().toUpperCase() || 'MXN';
    const effectiveTc = effectiveCur === 'MXN' ? 1 : Math.max(0.0001, Number(tipoCambio || 1));
    const trimmedTaxId = taxId.trim().toUpperCase();
    const isMexicanRfc = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(trimmedTaxId);
    const counterpartyRfc =
      mode === 'EXTRANJERO' ? 'XEXX010101000' : isMexicanRfc ? trimmedTaxId : 'XAXX010101000';

    onSubmit({
      companyId: activeCompanyId,
      isForeignNoCfdi: true,
      mode,
      direction: 'RECIBIDO',
      numFactExt: numFactExt.trim(),
      taxId: trimmedTaxId || undefined,
      country: country.trim().toUpperCase(),
      counterpartyRfc,
      counterpartyName: counterpartyName.trim(),
      conceptoPrincipal: concepto.trim(),
      moneda: effectiveCur,
      tipoCambio: effectiveTc,
      subtotal: Number(subtotal || 0),
      ivaTrasladado: Number(ivaTrasladado || 0),
      isrRetenido: 0,
      ivaRetenido: 0,
      metodoPago,
      formaPago: '03',
      fecha: fecha || getDefaultDateForPeriod(currentYear, currentPeriod),
      deductiblePct,
      tipoOperacionDiot: '85'
    });
  };

  const isDirty = Boolean(
    numFactExt.trim() ||
      taxId.trim() ||
      counterpartyName.trim() ||
      concepto.trim() ||
      subtotal > 0 ||
      ivaTrasladado > 0
  );

  const tipoCambioDisplay =
    moneda === 'MXN' ? '1.0000' : tipoCambioDraft !== null ? tipoCambioDraft : tipoCambio > 0 ? tipoCambio.toFixed(4) : '';
  const subtotalDisplay =
    subtotalDraft !== null ? subtotalDraft : subtotal > 0 ? subtotal.toFixed(2) : '';
  const ivaDisplay =
    ivaDraft !== null ? ivaDraft : ivaTrasladado > 0 ? ivaTrasladado.toFixed(2) : '';

  return {
    mode,
    handleModeChange,
    numFactExt,
    setNumFactExt,
    taxId,
    setTaxId,
    country,
    setCountry,
    counterpartyName,
    setCounterpartyName,
    concepto,
    setConcepto,
    moneda,
    setMoneda,
    handleMonedaChange,
    tipoCambio,
    setTipoCambio,
    tipoCambioDisplay,
    subtotal,
    subtotalDisplay,
    ivaTrasladado,
    ivaDisplay,
    handleDecimalChange,
    handleDecimalBlur,
    deductiblePct,
    setDeductiblePct,
    metodoPago,
    setMetodoPago,
    fecha,
    setFecha,
    formError,
    isDirty,
    resetForm,
    applyPreset,
    handleSubmit
  };
}
