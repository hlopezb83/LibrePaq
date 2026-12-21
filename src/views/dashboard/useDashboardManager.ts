import { useMemo, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loadDashboardSummary } from './loadDashboardSummary';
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
    queryFn: ({ client, signal }) => loadDashboardSummary(client, signal, activeCompanyId, currentYear, currentPeriod),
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
    const list = accounts.filter((a) => a.isAffectable && a.code.startsWith('102') && a.companyId === activeCompanyId);
    return [...new Set(list.map((a) => a.id))];
  }, [accounts, activeCompanyId]);

  const {
    data: bankSnapshot,
    isLoading: isBankRecLoading,
    isError: isBankRecError,
    isFetching: isBankRecFetching,
    refetch: refetchBankRec
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, bankAccountIds, currentYear, currentPeriod],
    queryFn: async () => {
      // No presentar un subconjunto de las cuentas como si fuera la conciliación del periodo.
      const reconciliations = await Promise.all(bankAccountIds.map(async (id) => {
        const rec = await apiClient.getBankReconciliation(activeCompanyId, id, currentYear, currentPeriod);
        if (
          rec.account.id !== id || rec.account.companyId !== activeCompanyId ||
          rec.ejercicio !== currentYear || rec.periodo !== currentPeriod ||
          rec.statementLines.some((line) => line.companyId !== activeCompanyId || line.accountId !== id)
        ) {
          throw new Error('La conciliación recibida no corresponde a la empresa, cuenta o periodo seleccionado.');
        }
        return rec;
      }));
      return aggregateBankReconciliations(reconciliations);
    },
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod && bankAccountIds.length > 0)
  });

  const bankRec = isBankRecError ? undefined : bankSnapshot;

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data: fiscalWorkpaper } = useQuery({
    queryKey: ['fiscal-workpaper', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getFiscalWorkpaper(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && data)
  });

  const refetch = useCallback(async () => {
    await Promise.all([refetchDashboard(), refetchAccounts(), bankAccountIds.length ? refetchBankRec() : undefined]);
  }, [refetchDashboard, refetchAccounts, refetchBankRec, bankAccountIds.length]);

  const handleOpenLedgerByCode = useCallback(
    (codeOrId: string) => openLedger(resolveLedgerAccountId(codeOrId, accounts)),
    [accounts, openLedger]
  );

  const trialBalanceSummary = useMemo(() => computeDashboardTrialBalanceSummary(accounts), [accounts]);

  const { autoPolizaMutation, batchAutoPolizaMutation, derived } = useDashboardDerivedAndMutations({
    data,
    bankRec,
    bankUnavailable: isBankRecError,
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
