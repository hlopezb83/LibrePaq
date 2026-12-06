import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api-client';

export function usePolizaImportPeriodLocks(params: {
  isOpen: boolean;
  companyId: string;
  yearsToCheck: readonly number[];
}) {
  const { isOpen, companyId, yearsToCheck } = params;
  const { data: lockChecks = [], isFetching: isCheckingLocks } = useQuery({
    queryKey: ['period-locks-import', companyId, yearsToCheck.join(',')],
    queryFn: () =>
      Promise.all(
        yearsToCheck.flatMap((year) =>
          Array.from({ length: 13 }, (_, idx) =>
            apiClient.getPeriodLock(companyId, year, idx + 1).catch(() => null)
          )
        )
      ),
    enabled: isOpen && Boolean(companyId)
  });

  const lockedPeriods = useMemo(() => {
    const set = new Set<string>();
    for (const row of lockChecks) {
      if (row?.isLocked) set.add(`${row.ejercicio}:${row.periodo}`);
    }
    return set;
  }, [lockChecks]);

  return { lockedPeriods, isCheckingLocks };
}
