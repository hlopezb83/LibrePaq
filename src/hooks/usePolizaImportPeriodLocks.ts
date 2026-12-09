import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { apiClient } from '../lib/api-client';
import { queryKeys } from '../lib/query-keys';

export function usePolizaImportPeriodLocks(params: {
  isOpen: boolean;
  companyId: string;
  yearsToCheck: readonly number[];
}) {
  const { isOpen, companyId, yearsToCheck } = params;
  const queries = useQueries({
    queries: yearsToCheck.map((year) => ({
      queryKey: queryKeys.periodLocksByYear(companyId, year),
      queryFn: () => apiClient.getPeriodLocksByYear(companyId, year),
      enabled: isOpen && Boolean(companyId)
    }))
  });

  const isCheckingLocks = queries.some((q) => q.isFetching);

  const lockedPeriods = useMemo(() => {
    const set = new Set<string>();
    for (const q of queries) {
      for (const row of q.data ?? []) {
        if (row?.isLocked) set.add(`${row.ejercicio}:${row.periodo}`);
      }
    }
    return set;
  }, [queries]);

  return { lockedPeriods, isCheckingLocks };
}
