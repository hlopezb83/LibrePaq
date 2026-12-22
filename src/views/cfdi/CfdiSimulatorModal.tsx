import { useQuery } from '@tanstack/react-query';
import { checkReviewMode, usesReview } from '../../lib/bank-review';
import { useOptionalCompany } from '../../context/CompanyContext';
import React, { useEffect, useState } from 'react';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-constants';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import type { Company } from '../../shared/types';
import { useCfdiSimulatorForm } from './useCfdiSimulatorForm';
import { ComprobanteExtranjeroContenido } from './ComprobanteExtranjeroContenido';

export interface CfdiSimulatorModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  activeCompany?: Company | null;
  activeCompanyId: string;
  requiresReview?: boolean;
  currentYear: number;
  currentPeriod: number;
  onClose: () => void;
  onSubmit: (payload: ForeignNoCfdiPayload) => void;
  isPending: boolean;
}

export function useComprobanteExtranjero({
  dialogRef, isOpen, activeCompany, requiresReview, activeCompanyId, currentYear, currentPeriod, onClose, onSubmit, isPending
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
  } = useCfdiSimulatorForm({ requiresReview, activeCompanyId, currentYear, currentPeriod, isOpen, onSubmit });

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

  return {
    requiresReview, dialogRef, isOpen, isPending, confirmDiscard, setConfirmDiscard, mode, handleModeChange,
    numFactExt, setNumFactExt, taxId, setTaxId, country, setCountry, counterpartyName,
    setCounterpartyName, concepto, setConcepto, moneda, handleMonedaChange, tipoCambio,
    tipoCambioDisplay, dofRateInfo, applyDofRate, subtotalDisplay, ivaDisplay,
    handleDecimalChange, handleDecimalBlur, deductiblePct, setDeductiblePct, metodoPago,
    setMetodoPago, fecha, setFecha, fieldErrors, derivedPeriod, isDirty, applyPreset,
    handleSubmit, forceClose, handleRequestClose, isForeign, showDemoPresets,
    activePeriodLabel, effectiveTc, totalOrig, totalMxn
  };
}

function Capture(props: CfdiSimulatorModalProps) {
  const estado = useComprobanteExtranjero(props);
  return <ComprobanteExtranjeroContenido {...estado} />;
}

function VerifiedCapture(props: CfdiSimulatorModalProps) {
  const session = useOptionalCompany();
  const company = props.activeCompanyId;
  const mode = useQuery({
    queryKey: ['erp27-capture', company, session?.actorId, session?.effectiveCompanyRole],
    queryFn: () => usesReview(company),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (mode.isError) return <div role="alert">No se pudo verificar el acceso al comprobante.
    <button onClick={() => void mode.refetch()}>Reintentar</button>
    <button onClick={props.onClose}>Cerrar</button></div>;
  if (!mode.isSuccess) return <p role="status">Verificando la empresa…</p>;
  return <Capture key={company} {...props} requiresReview={mode.data} />;
}

export function CfdiSimulatorModal(props: CfdiSimulatorModalProps) {
  if (props.isOpen && checkReviewMode() && !isSandboxDemoCompany(props.activeCompany)) {
    return <VerifiedCapture {...props} />;
  }
  return <Capture {...props} />;
}
