import { useMemo, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useUIModal } from '../../context/UIModalContext';
import { apiClient } from '../../lib/api-client';
import {
  aggregateBankReconciliations,
  computeDashboardTrialBalanceSummary,
  resolveLedgerAccountId
} from '../../lib/services/dashboard.helpers';
import { useDashboardDerivedAndMutations } from './useDashboardDerivedAndMutations';

export function useDashboardManager() {
  const { activeCompany, activeCompanyId, updatePeriod, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const toast = useToast();
  const { openLedger, openDeliverables } = useUIModal();

  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;

  const {
    data,
    isLoading: isDashboardLoading,
    isError: isDashboardError,
    isFetching: isDashboardFetching,
    error: dashboardError,
    refetch: refetchDashboard
  } = useQuery({
    queryKey: ['dashboard', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getDashboard(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const {
    data: accounts = [],
    isLoading: isAccountsLoading,
    isError: isAccountsError,
    isFetching: isAccountsFetching,
    error: accountsError,
    refetch: refetchAccounts
  } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: thirdParties = [] } = useQuery({
    queryKey: ['third-parties', activeCompanyId],
    queryFn: () => apiClient.getThirdParties(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const bankAccountIds = useMemo(() => {
    const list = accounts.filter((a) => a.isAffectable && a.code.startsWith('102')).map((a) => a.id);
    return list.length > 0 ? list : [`${activeCompanyId}_102-01-001`];
  }, [accounts, activeCompanyId]);

  const {
    data: bankRec,
    isLoading: isBankRecLoading,
    isError: isBankRecError,
    isFetching: isBankRecFetching,
    refetch: refetchBankRec
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, bankAccountIds, currentYear, currentPeriod],
    queryFn: async () => {
      const settled = await Promise.allSettled(
        bankAccountIds.map((id) => apiClient.getBankReconciliation(activeCompanyId, id, currentYear, currentPeriod))
      );
      const fulfilled = settled
        .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof apiClient.getBankReconciliation>>> => r.status === 'fulfilled')
        .map((r) => r.value);
      if (fulfilled.length === 0) {
        const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        throw firstErr?.reason ?? new Error('No se pudo consultar la conciliación bancaria.');
      }
      return aggregateBankReconciliations(fulfilled);
    },
    enabled: Boolean(activeCompanyId && bankAccountIds.length > 0)
  });

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data: fiscalWorkpaper } = useQuery({
    queryKey: ['fiscal-workpaper', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getFiscalWorkpaper(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const refetch = useCallback(async () => {
    await Promise.all([refetchDashboard(), refetchAccounts(), refetchBankRec()]);
  }, [refetchDashboard, refetchAccounts, refetchBankRec]);

  const handleOpenLedgerByCode = useCallback(
    (codeOrId: string) => openLedger(resolveLedgerAccountId(codeOrId, accounts)),
    [accounts, openLedger]
  );

  const trialBalanceSummary = useMemo(() => computeDashboardTrialBalanceSummary(accounts), [accounts]);

  const { autoPolizaMutation, batchAutoPolizaMutation, derived } = useDashboardDerivedAndMutations({
    data,
    bankRec,
    trialBalanceSummary,
    thirdParties,
    fiscalWorkpaper,
    accounts,
    isReadOnly,
    isPeriodLocked
  });

  return {
    activeCompanyId,
    updatePeriod,
    toast,
    openDeliverables,
    handleOpenLedgerByCode,
    accountsCount: accounts.length,
    bankRec,
    isBankRecLoading,
    isBankRecError,
    isLoading: isDashboardLoading || isAccountsLoading,
    isError: isDashboardError || isAccountsError,
    isFetching: isDashboardFetching || isAccountsFetching || isBankRecFetching,
    error: dashboardError ?? accountsError,
    refetch,
    isPeriodLocked,
    isReadOnly,
    trialBalanceSummary,
    autoPolizaMutation,
    batchAutoPolizaMutation,
    derived
  };
}
