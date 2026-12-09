import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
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

  const { data: cfdis = [] } = useQuery({
    queryKey: queryKeys.cfdis(activeCompanyId, effectiveYear, effectivePeriod),
    queryFn: () =>
      apiClient.getCfdis(activeCompanyId, {
        ejercicio: effectiveYear,
        periodo: effectivePeriod
      }),
    enabled: Boolean(activeCompanyId && !isPublicPage)
  });

  const targetYm = `${effectiveYear}-${String(effectivePeriod).padStart(2, '0')}`;
  const pendingCfdisCount = cfdis.filter((c) => {
    if (
      c.polizaId ||
      c.statusSat === 'CANCELADO' ||
      (c.tipoComprobante as string) === 'T' ||
      (c.tipoComprobante === 'N' && c.direction === 'RECIBIDO') ||
      isZeroNetCfdi(c)
    ) {
      return false;
    }
    const effectiveDate = c.fechaPago || c.fecha || '';
    return effectiveDate.startsWith(targetYm);
  }).length;

  const primaryBankAccountId =
    accounts.find((a) => a.isAffectable && a.code.startsWith('102'))?.id ?? '';

  const { data: bankRecon } = useQuery({
    queryKey: queryKeys.bankReconciliation(
      activeCompanyId,
      primaryBankAccountId,
      activeYear,
      activePeriod
    ),
    queryFn: () =>
      apiClient.getBankReconciliation(
        activeCompanyId,
        primaryBankAccountId,
        effectiveYear,
        effectivePeriod
      ),
    enabled: Boolean(activeCompanyId && primaryBankAccountId && activeYear && activePeriod && !isPublicPage)
  });

  const unreconciledBankLinesCount =
    bankRecon?.statementLines?.filter((line) => !line.matchedMovementId).length ?? 0;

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
    pendingCfdisCount,
    unreconciledBankLinesCount,
    togglePeriodLockMutation,
    togglePeriodLock
  };
}
