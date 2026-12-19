import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useToast } from '../../context/ToastContext';
import type { AccountWithBalance } from '../../shared/types';
import { useBancosCsvAndManualForm } from './useBancosCsvAndManualForm';

/**
 * Encapsula consultas, mutaciones y carga CSV del módulo de Conciliación Bancaria.
 */
export function useBancosTabState(params: {
  activeCompanyId: string;
  currentYear?: number;
  currentPeriod?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  enabled: boolean;
}) {
  const { activeCompanyId, currentYear, currentPeriod, accounts, isPeriodLocked, isReadOnlyClient = false, enabled } = params;
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar la conciliación bancaria.'
    : 'Periodo bloqueado ante el SAT. No es posible alterar la conciliación.';
  const queryClient = useQueryClient();
  const toast = useToast();
  const defaultPeriodDate = getDefaultDateForPeriod(currentYear, currentPeriod);

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  useEffect(() => {
    setSelectedBankId('');
  }, [activeCompanyId, defaultPeriodDate]);

  const bankAccounts = useMemo(
    () => accounts.filter((a) => a.isAffectable && a.code.startsWith('102')),
    [accounts]
  );
  const effectiveBankId = selectedBankId || bankAccounts[0]?.id || '';

  const {
    data: reconData,
    isLoading: isLoadingRecon,
    isError: isErrorRecon,
    error: errorRecon,
    refetch: refetchRecon
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, effectiveBankId, currentYear, currentPeriod],
    queryFn: () => apiClient.getBankReconciliation(activeCompanyId, effectiveBankId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && effectiveBankId) && enabled
  });

  const autoMatchMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) throw new Error(lockMsg);
      return apiClient.autoMatchBankReconciliation(activeCompanyId, effectiveBankId, currentYear, currentPeriod);
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        activeCompanyId
      );
      if (res.matchedCount > 0) {
        toast.success(
          'Conciliación automática completada',
          `Se cruzaron ${res.matchedCount} movimientos con la contabilidad.`
        );
      } else {
        toast.info('Todos los movimientos coincidentes en importe ya se encuentran conciliados');
      }
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo completar la conciliación automática.'));
    }
  });

  const createPolizaFromBankMutation = useMutation({
    mutationFn: (arg: string | { lineId: string; counterAccountCode?: string; desglosarIva?: boolean }) => {
      if (isWriteLocked) throw new Error(lockMsg);
      if (typeof arg === 'string') return apiClient.createPolizaFromBankLine(arg, { desglosarIva: true });
      return apiClient.createPolizaFromBankLine(arg.lineId, {
        counterAccountCode: arg.counterAccountCode,
        desglosarIva: arg.desglosarIva ?? true
      });
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        activeCompanyId
      );
      toast.success(
        'Póliza contable generada',
        'Registrada desde el estado de cuenta y partida conciliada.'
      );
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la póliza desde el movimiento bancario.'));
    }
  });

  const unmatchBankLineMutation = useMutation({
    mutationFn: (lineId: string) => {
      if (isWriteLocked) throw new Error(lockMsg);
      return apiClient.unmatchBankLine(lineId);
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        activeCompanyId
      );
      toast.info('Movimiento bancario desconciliado. Disponible para nueva correspondencia.');
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo desconciliar el movimiento bancario.'));
    }
  });

  const csvAndManual = useBancosCsvAndManualForm({
    activeCompanyId,
    effectiveBankId,
    defaultPeriodDate,
    isWriteLocked,
    lockMsg
  });

  const reconFormula = useMemo(() => {
    if (!reconData) return null;
    const cargosBancoNoRegistrados = reconData.statementLines.filter((l) => !l.matchedMovementId).reduce((s: number, l) => s + l.cargoBanco, 0);
    const depositosBancoNoRegistrados = reconData.statementLines.filter((l) => !l.matchedMovementId).reduce((s: number, l) => s + l.abonoBanco, 0);
    const cargosContablesEnTransito = reconData.bookMovements.filter((b) => !b.isMatched).reduce((s: number, b) => s + b.cargoContable, 0);
    const abonosContablesEnTransito = reconData.bookMovements.filter((b) => !b.isMatched).reduce((s: number, b) => s + b.abonoContable, 0);
    const saldoConciliadoEstimado = reconData.summary.saldoFinalLibros + depositosBancoNoRegistrados - cargosBancoNoRegistrados;
    return {
      cargosBancoNoRegistrados,
      depositosBancoNoRegistrados,
      cargosContablesEnTransito,
      abonosContablesEnTransito,
      saldoConciliadoEstimado
    };
  }, [reconData]);

  const activeBankLineId = createPolizaFromBankMutation.isPending
    ? (typeof createPolizaFromBankMutation.variables === 'string'
        ? createPolizaFromBankMutation.variables
        : createPolizaFromBankMutation.variables?.lineId ?? null)
    : unmatchBankLineMutation.isPending
    ? unmatchBankLineMutation.variables ?? null
    : null;

  return {
    ...csvAndManual,
    selectedBankId,
    setSelectedBankId,
    bankAccounts,
    effectiveBankId,
    reconData,
    isLoadingRecon,
    isErrorRecon,
    errorRecon,
    refetchRecon,
    autoMatchMutation,
    createPolizaFromBankMutation,
    unmatchBankLineMutation,
    activeBankLineId,
    reconFormula
  };
}
