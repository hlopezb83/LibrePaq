import { useEffect, useState } from 'react';
import { useCompany } from '../../context/CompanyContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { usePapelDia17 } from './usePapelDia17';
import { PapelDia17Contenido } from './PapelDia17Contenido';

export interface PapelDia17TabProps {
  companyId: string;
  year: number;
  period: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenDeliverable?: (tab: 'DOSSIER' | 'BALANZA' | 'RESULTADOS' | 'BALANCE' | 'DIA17' | 'CONFIG') => void;
}

export function usePanelDia17({
  companyId,
  year,
  period,
  isPeriodLocked = false,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  onDirtyChange,
  onOpenDeliverable
}: PapelDia17TabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode, effectiveCompanyRole } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const canEditFiscalParams =
    !isReadOnlyClient &&
    !isReadOnlySupportMode &&
    !isReadOnlyClientProp &&
    ['OWNER', 'SOCIO', 'CONTADOR'].includes(effectiveCompanyRole ?? '');
  const isWriteLocked = isPeriodLocked || !canEditFiscalParams;
  const lockTitle = isReadOnly
    ? 'Modo solo lectura'
    : !canEditFiscalParams
      ? 'Rol Auxiliar: solo OWNER, SOCIO o CONTADOR pueden editar parámetros fiscales o provisionar impuestos'
      : 'Periodo fiscal bloqueado ante el SAT';
  const unsavedTitle = 'Aplica los cambios con Recalcular antes de continuar';
  const [confirmProvision, setConfirmProvision] = useState(false);
  const [showAllEfos, setShowAllEfos] = useState(false);
  const provisionLock = useSubmitLock();
  const saveLock = useSubmitLock();

  useEffect(() => {
    setConfirmProvision(false);
    setShowAllEfos(false);
  }, [companyId, year, period]);

  const {
    workpaper,
    loadingWp,
    isErrorWp,
    errorWp,
    refetchWp,
    draftParams,
    updateDraftField,
    normalizeDraftField,
    hasUnsavedParams,
    coefError,
    tcUsdError,
    hasValidationError,
    existingProvisionPoliza,
    existingExchangePoliza,
    unpostedPaidCfdisCount, lossSync, applySuggestedLosses, resetTaxParams,
    copiedSatDyp,
    handleCopySatDyp,
    saveTaxParamsMutation,
    genTaxProvisionMutation,
    genExchangePolizaMutation
  } = usePapelDia17({ companyId, year, period, isPeriodLocked, isReadOnlyClient: !canEditFiscalParams, onFeedback });

  useEffect(() => {
    onDirtyChange?.(hasUnsavedParams);
    return () => onDirtyChange?.(false);
  }, [hasUnsavedParams, onDirtyChange]);

  useEffect(() => {
    if (!genTaxProvisionMutation.isPending) provisionLock.release();
  }, [genTaxProvisionMutation.isPending, provisionLock]);

  useEffect(() => {
    if (!saveTaxParamsMutation.isPending) saveLock.release();
  }, [saveTaxParamsMutation.isPending, saveLock]);

  return {
    year, period, onOpenDeliverable, isReadOnly, isWriteLocked, lockTitle, unsavedTitle,
    confirmProvision, setConfirmProvision, showAllEfos, setShowAllEfos, provisionLock,
    saveLock, workpaper, loadingWp, isErrorWp, errorWp, refetchWp, draftParams,
    updateDraftField, normalizeDraftField, hasUnsavedParams, coefError, tcUsdError,
    hasValidationError, existingProvisionPoliza, existingExchangePoliza,
    unpostedPaidCfdisCount, lossSync, applySuggestedLosses, resetTaxParams, copiedSatDyp,
    handleCopySatDyp, saveTaxParamsMutation, genTaxProvisionMutation,
    genExchangePolizaMutation
  };
}

export function PapelDia17Tab(props: PapelDia17TabProps) {
  const estado = usePanelDia17(props);
  return <PapelDia17Contenido {...estado} />;
}
