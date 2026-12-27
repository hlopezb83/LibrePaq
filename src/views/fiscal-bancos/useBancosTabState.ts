import { recibirCambioPoliza } from '../../lib/aviso-poliza';
import { formulaBanco } from './formulaBanco';
import { bankEligible } from '../../shared/bank-registry';
import { bankChoiceRequired, selectableBank } from '../../shared/engine/add-posting-bank-choice';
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
  actorId?: string;
  role?: string | null;
  currentYear?: number;
  currentPeriod?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  enabled: boolean;
}) {
  const { activeCompanyId, currentYear, currentPeriod, accounts, isPeriodLocked, isReadOnlyClient = false, enabled } = params;
  const registryActive = bankChoiceRequired(accounts);
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar la conciliación bancaria.'
    : 'Periodo bloqueado ante el SAT. No es posible alterar la conciliación.';
  const queryClient = useQueryClient();
  const toast = useToast();
  const defaultPeriodDate = getDefaultDateForPeriod(currentYear, currentPeriod);

  // Sólo la última cuenta, en memoria de la sesión. Nunca se restauran partidas marcadas.
  const selectionKey = JSON.stringify([activeCompanyId, params.actorId, params.role, isReadOnlyClient]);
  const [selection, setSelection] = useState(() => {
    const saved = params.actorId && queryClient.getQueryData<{ key: string; id: string }>(['bank-last-selection']);
    return saved && saved.key === selectionKey ? saved : { key: selectionKey, id: '' };
  });
  const selectedBankId = selection.key === selectionKey ? selection.id : '';
  useEffect(() => {
    if (selection.key !== selectionKey) setSelection({ key: selectionKey, id: '' });
    if (params.actorId && enabled) {
      queryClient.setQueryDefaults(['bank-last-selection'], { gcTime: Infinity });
      queryClient.setQueryData(['bank-last-selection'], { key: selectionKey, id: selectedBankId });
    }
  }, [selection.key, selectionKey, queryClient, selectedBankId, params.actorId, enabled]);
  const setSelectedBankId = (id: string) => setSelection({ key: selectionKey, id });

  const bankAccounts = useMemo(
    () => accounts.filter(a => a.companyId === activeCompanyId && bankEligible(a) && (registryActive || /^102[.-]/.test(a.code)) &&
      (!registryActive || (selectableBank(a) &&
        (!a.bankValidFrom || a.bankValidFrom.slice(0, 7) <= defaultPeriodDate.slice(0, 7)) &&
        (!a.bankValidTo || a.bankValidTo.slice(0, 7) >= defaultPeriodDate.slice(0, 7))))),
    [accounts, activeCompanyId, registryActive, defaultPeriodDate]
  );
  // Sólo se permite el valor inicial automático antes de elegir una cuenta en el catálogo clásico.
  const initialBankId = registryActive ? '' : bankAccounts[0]?.id ?? '';
  const effectiveBankId = selectedBankId
    ? bankAccounts.find(a => a.id === selectedBankId)?.id ?? ''
    : initialBankId;
  const isWriteLocked = isPeriodLocked || isReadOnlyClient || !effectiveBankId;

  const {
    data: reconData,
    isLoading: isLoadingRecon,
    isError: isErrorRecon,
    error: errorRecon,
    refetch: refetchRecon
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, effectiveBankId, currentYear, currentPeriod],
    queryFn: () => apiClient.getBankReconciliation(activeCompanyId, effectiveBankId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && effectiveBankId) && enabled,
    refetchOnWindowFocus: 'always'
  });

  useEffect(() => {
    if (activeCompanyId && effectiveBankId && enabled) {
      return recibirCambioPoliza(activeCompanyId, () => { void refetchRecon(); });
    }
    return undefined;
  }, [activeCompanyId, effectiveBankId, enabled, refetchRecon]);

  const autoMatchMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) throw new Error(lockMsg);
      if (registryActive) throw Error('Revisa y confirma las propuestas de conciliación.');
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

  const reconFormula = useMemo(() => reconData ? formulaBanco(reconData) : null, [reconData]);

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
