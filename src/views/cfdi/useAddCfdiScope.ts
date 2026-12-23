import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { checkReviewMode, usesReview } from '../../lib/bank-review';

interface AddCfdiScope {
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  actor: string;
  isReadOnlyClient: boolean;
}

export function useAddCfdiScope({
  activeCompanyId, currentYear, currentPeriod, actor, isReadOnlyClient
}: AddCfdiScope) {
  const requiresScope = checkReviewMode();
  const scope = useQuery({
    queryKey: ['erp27-add', activeCompanyId, actor],
    queryFn: () => usesReview(activeCompanyId),
    enabled: Boolean(activeCompanyId) && requiresScope && !isReadOnlyClient,
    retry: false, gcTime: 0
  });
  // En la nube sólo se proyecta el piloto confirmado. El motor local conserva sus reglas.
  const scopeUnknown = requiresScope && (!activeCompanyId || !scope.isSuccess || scope.fetchStatus !== 'idle');
  const addPilot = !isReadOnlyClient && !scopeUnknown && (scope.data ?? !requiresScope);
  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient || scopeUnknown;

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });
  const { data: businessSegments = [] } = useQuery({
    queryKey: ['business-segments', activeCompanyId],
    queryFn: () => apiClient.listBusinessSegments(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const affectableAccounts = useMemo(() => accounts.filter((a) => a.isAffectable), [accounts]);
  return { addPilot, isPeriodLocked, isWriteBlocked, accounts, affectableAccounts, businessSegments };
}
