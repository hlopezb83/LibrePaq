import { useJournal } from './useJournal';
import { useBancosVinculados } from './useBancosVinculados';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { isCfdiPendingForPoliza } from '../../lib/services/cfdi-filter';
import { usePolizaImportPeriodLocks } from '../../hooks/usePolizaImportPeriodLocks';
import type { PolizaPeriodScope } from './filterPolizas';

export { usePolizaImportPeriodLocks };

export function usePolizasDataQueries(
  options: Parameters<typeof useJournal>[6], editor: boolean, activeCompanyId: string,
  currentYear?: number,
  currentPeriod?: number,
  periodScope: PolizaPeriodScope = 'CURRENT',
  periodFrom: number = 1,
  periodTo: number = 12
) {
  const effectiveYear = currentYear ?? 2026;
  const effectivePeriod = currentPeriod ?? 10;
  const current = periodScope === 'CURRENT';
  const from = current ? effectivePeriod : periodScope === 'YTD' ? 1 : Math.max(1, Math.min(13, periodFrom));
  const to = current || periodScope === 'YTD' ? effectivePeriod : Math.max(from, Math.min(13, periodTo));
  const { rawPolizas = [], ...journal } = useJournal(activeCompanyId, effectiveYear, effectivePeriod, from, to, current, options);

  const polizas = useMemo(() => {
    if (periodScope === 'CURRENT') return rawPolizas;
    const fromP = periodScope === 'YTD' ? 1 : Math.max(1, Math.min(13, periodFrom));
    const toP =
      periodScope === 'YTD'
        ? effectivePeriod
        : Math.max(fromP, Math.min(13, periodTo));
    return rawPolizas.filter((p) => p.periodo >= fromP && p.periodo <= toP);
  }, [rawPolizas, periodScope, periodFrom, periodTo, effectivePeriod]);

  const { data: accounts = [], isLoading: isLoadingAccounts } = useQuery({
    queryKey: queryKeys.accounts(activeCompanyId, currentYear, currentPeriod),
    queryFn: () => apiClient.getAccounts(activeCompanyId, effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });

  const { data: cfdis = [] } = useQuery({
    queryKey: queryKeys.cfdis(activeCompanyId),
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId && editor)
  });

  const { data: periodLock, isLoading: isLoadingPeriodLock } = useQuery({
    queryKey: queryKeys.periodLock(activeCompanyId, currentYear, currentPeriod),
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });

  const { data: period13Lock } = useQuery({
    queryKey: queryKeys.periodLock(activeCompanyId, currentYear, 13),
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, effectiveYear, 13),
    enabled: Boolean(activeCompanyId && currentYear)
  });

  const { data: businessSegments = [] } = useQuery({
    queryKey: queryKeys.businessSegments(activeCompanyId),
    queryFn: () => apiClient.listBusinessSegments(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const { data: polizaTemplates = [] } = useQuery({
    queryKey: queryKeys.polizaTemplates(activeCompanyId),
    queryFn: () => apiClient.listPolizaTemplates(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const { data: allPeriodLocks = [] } = useQuery({
    queryKey: queryKeys.periodLocksByYear(activeCompanyId, effectiveYear),
    queryFn: () => apiClient.getPeriodLocksByYear(activeCompanyId, effectiveYear),
    enabled: Boolean(activeCompanyId && currentYear && periodScope !== 'CURRENT')
  });

  const periodLocksMap = useMemo(() => {
    const map: Record<number, boolean> = {};
    for (const lock of allPeriodLocks) {
      if (lock) map[lock.periodo] = Boolean(lock.isLocked);
    }
    return map;
  }, [allPeriodLocks]);

  const isPeriodLocked = Boolean(periodLock?.isLocked);
  const isPeriod13Locked = currentPeriod === 13 ? isPeriodLocked : Boolean(period13Lock?.isLocked);
  const affectableAccounts = useMemo(() => accounts.filter((a) => a.isAffectable), [accounts]);
  const bankLabels = useBancosVinculados(activeCompanyId, affectableAccounts, editor);
  const pendingCfdis = useMemo(() => cfdis.filter(isCfdiPendingForPoliza), [cfdis]);

  return {
    polizas,
    ...journal,
    accounts,
    isLoadingAccounts,
    cfdis,
    isLoadingPeriodLock,
    isPeriodLocked,
    isPeriod13Locked,
    periodLocksMap,
    affectableAccounts,
    bankLabels,
    pendingCfdis,
    businessSegments,
    polizaTemplates
  };
}
