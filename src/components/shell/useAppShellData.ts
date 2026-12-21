import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { ToastContextType } from '../../context/ToastContext';

interface UseAppShellDataParams {
  activeCompanyId: string;
  activeYear?: number;
  activePeriod?: number;
  isPublicPage: boolean;
  hasOpenedCmd: boolean;
  toast: ToastContextType;
}

export function useAppShellData({
  activeCompanyId,
  activeYear,
  activePeriod,
  isPublicPage,
  hasOpenedCmd,
  toast
}: UseAppShellDataParams) {
  const queryClient = useQueryClient();
  const fallback = getCurrentFiscalPeriod();
  const effectiveYear = activeYear ?? fallback.year;
  const effectivePeriod = activePeriod ?? fallback.period;

  const { data: accounts = [] } = useQuery({
    queryKey: queryKeys.accounts(activeCompanyId, activeYear, activePeriod),
    queryFn: () => apiClient.getAccounts(activeCompanyId, activeYear, activePeriod),
    enabled: Boolean(activeCompanyId && !isPublicPage)
  });

  const { data: polizas = [] } = useQuery({
    queryKey: queryKeys.polizas(activeCompanyId, activeYear, activePeriod),
    queryFn: () => apiClient.getPolizas(activeCompanyId, activeYear, activePeriod),
    enabled: Boolean(activeCompanyId && !isPublicPage && hasOpenedCmd)
  });

  const { data: periodLock } = useQuery({
    queryKey: queryKeys.periodLock(activeCompanyId, activeYear, activePeriod),
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId && activeYear && activePeriod && !isPublicPage)
  });

  const pendingDocs = useQuery({
    queryKey: [...queryKeys.cfdis(activeCompanyId, effectiveYear, effectivePeriod), 'pending'],
    queryFn: () => apiClient.getWorkspaceCount(activeCompanyId, 'pending', effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId && !isPublicPage)
  });

  const pendingBank = useQuery({
    queryKey: [...queryKeys.bankReconciliation(activeCompanyId, '', effectiveYear, effectivePeriod), 'count'],
    queryFn: () => apiClient.getWorkspaceCount(activeCompanyId, 'bank', effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId && !isPublicPage)
  });
  const checking = pendingDocs.isFetching || pendingBank.isFetching;
  const failed = pendingDocs.isError || pendingBank.isError || pendingDocs.isPaused || pendingBank.isPaused;
  const preLockCheck = {
    failed,
    checking: checking || (!failed && (pendingDocs.isPending || pendingBank.isPending)),
    retry: () => { void Promise.all([pendingDocs.refetch(), pendingBank.refetch()]); }
  };

  const periodLockSubmitLock = useSubmitLock();

  const togglePeriodLockMutation = useMutation({
    mutationFn: (nextLocked: boolean) =>
      apiClient.setPeriodLock({
        companyId: activeCompanyId,
        ejercicio: effectiveYear,
        periodo: effectivePeriod,
        isLocked: nextLocked
      }),
    onSuccess: (_, nextLocked) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.periodLocksRoot(activeCompanyId)
      });
      const targetPeriod = activePeriod ?? 1;
      const mesNombre = MESES_SAT.find((m) => m.periodo === targetPeriod)?.nombre ?? '';
      const label = `P${String(targetPeriod).padStart(2, '0')}`;
      const descPeriodo = mesNombre ? `${mesNombre} ${effectiveYear} (${label})` : `${label} ${effectiveYear}`;
      if (nextLocked) {
        toast.warning(`Periodo ${descPeriodo} bloqueado contra cambios fiscales`);
      } else {
        toast.success(`Periodo ${descPeriodo} reabierto para captura contable`);
      }
    },
    onError: (err: Error) => {
      toast.error(
        'No se pudo actualizar el candado del periodo',
        toFriendlyErrorMessage(err, 'No se pudo actualizar el candado del periodo.')
      );
    }
  });

  const togglePeriodLock = useCallback(
    (nextLocked: boolean) =>
      periodLockSubmitLock.runLocked(() => togglePeriodLockMutation.mutateAsync(nextLocked)),
    [periodLockSubmitLock, togglePeriodLockMutation]
  );

  return {
    accounts,
    polizas,
    periodLock,
    preLockCheck,
    pendingCfdisCount: pendingDocs.data,
    unreconciledBankLinesCount: pendingBank.data,
    togglePeriodLockMutation,
    togglePeriodLock
  };
}
