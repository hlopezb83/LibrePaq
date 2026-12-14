import { useEffect } from 'react';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { AccountWithBalance } from '../../shared/types';
import { useInventarioCosto } from './useInventarioCosto';
import { InventarioCostoContenido } from './InventarioCostoContenido';

export interface InventarioCostoTabProps {
  companyId?: string;
  year?: number;
  period?: number;
  accounts?: AccountWithBalance[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback?: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function usePanelInventario({
  companyId,
  year,
  period,
  accounts: accountsProp,
  isPeriodLocked = false,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  onDirtyChange
}: InventarioCostoTabProps) {
  const { activeCompanyId, activeCompany, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const isLocked = isPeriodLocked || isReadOnly;
  const lockReason = isPeriodLocked ? 'Periodo fiscal bloqueado ante el SAT' : isReadOnly ? 'Modo solo lectura' : null;
  const toast = useToast();
  const saveLock = useSubmitLock();
  const polizaLock = useSubmitLock();

  const targetCompanyId = companyId ?? activeCompanyId;
  const targetYear = year ?? activeCompany?.currentYear ?? 2026;
  const targetPeriod = period ?? activeCompany?.currentPeriod ?? 10;
  const periodLabel = `P${String(targetPeriod).padStart(2, '0')}/${targetYear}`;

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    if (onFeedback) onFeedback(msg, type);
    else if (type === 'error') toast.error(msg);
    else toast.success(msg);
  };

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    method,
    handleMethodChange,
    initialInput,
    setInitialInput,
    purchasesInput,
    setPurchasesInput,
    finalInput,
    setFinalInput,
    isDirty,
    setIsDirty,
    confirmPoliza,
    setConfirmPoliza,
    purchasesFromBalance,
    hasOverride,
    liveCost,
    exceedsAvailable,
    hasAnalyticalAdjustment,
    polizaPlan,
    polizaError,
    saveMutation,
    createPolizaMutation
  } = useInventarioCosto({
    targetCompanyId,
    targetYear,
    targetPeriod,
    periodLabel,
    accountsProp,
    isLocked,
    notify
  });

  useEffect(() => {
    if (!saveMutation.isPending) saveLock.release();
  }, [saveMutation.isPending, saveLock]);

  useEffect(() => {
    if (!createPolizaMutation.isPending) polizaLock.release();
  }, [createPolizaMutation.isPending, polizaLock]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  return {
    isLocked, lockReason, saveLock, polizaLock, periodLabel, data, isLoading, isError, error,
    refetch, method, handleMethodChange, initialInput, setInitialInput, purchasesInput,
    setPurchasesInput, finalInput, setFinalInput, isDirty, setIsDirty, confirmPoliza,
    setConfirmPoliza, purchasesFromBalance, hasOverride, liveCost, exceedsAvailable,
    hasAnalyticalAdjustment, polizaPlan, polizaError, saveMutation, createPolizaMutation
  };
}

export function InventarioCostoTab(props: InventarioCostoTabProps) {
  const estado = usePanelInventario(props);
  return <InventarioCostoContenido {...estado} />;
}
