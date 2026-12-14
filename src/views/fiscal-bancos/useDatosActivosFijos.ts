import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { isSupabaseConfigured } from '../../lib/cloud-session';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import { evaluateResicoPmInvestmentCap, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';
import type { AccountWithBalance } from '../../shared/types';
import { adjustLocalAssetsWithInpc } from './useActivosFijosHelpers';

interface UseActivosFijosParams {
  companyId: string;
  year: number;
  period?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
}

export function useDatosActivosFijos({
  companyId,
  year,
  period,
  accounts,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onFeedback
}: UseActivosFijosParams) {
  const { activeCompany } = useCompany();
  const activePeriod = period ?? activeCompany?.currentPeriod ?? 10;
  const isResicoPm =
    (activeCompany?.regimenFiscal ?? '').slice(0, 3) === '626' &&
    (activeCompany?.rfc ?? '').trim().length === 12;
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar activos fijos.'
    : 'Periodo bloqueado ante el SAT. No es posible modificar activos fijos.';
  const assertWritable = () => {
    if (isReadOnlyWriteBlocked()) throw new Error(getReadOnlyWriteErrorMessage());
    if (isWriteLocked) throw new Error(lockMsg);
  };
  const queryClient = useQueryClient();
  const affectableAccounts = accounts.filter((a) => a.isAffectable);

  const {
    data: rawFixedAssetsData,
    isLoading: loadingAssets,
    isError: isErrorAssets,
    error: errorAssets,
    refetch: refetchAssets
  } = useQuery({
    queryKey: ['fixed-assets', companyId, year, activePeriod],
    queryFn: () => apiClient.getFixedAssets(companyId, year, activePeriod),
    enabled: Boolean(companyId)
  });

  const { data: periodPolizas = [] } = useQuery({
    queryKey: ['polizas', companyId, year, activePeriod],
    queryFn: () => apiClient.getPolizas(companyId, year, activePeriod),
    enabled: Boolean(companyId)
  });

  const { data: customInpcEntries = [] } = useQuery({
    queryKey: ['custom-inpc', companyId],
    queryFn: () => apiClient.listCustomInpcEntries(companyId),
    enabled: Boolean(companyId)
  });

  const hasDepPolizaThisPeriod = hasExistingDepreciationPoliza(periodPolizas);
  const usingCloud =
    typeof window !== 'undefined' &&
    isSupabaseConfigured &&
    (window.location.hostname !== 'localhost' || window.location.search.includes('cloud=true'));

  const fixedAssetsData =
    rawFixedAssetsData && hasDepPolizaThisPeriod && !usingCloud
      ? adjustLocalAssetsWithInpc(rawFixedAssetsData, periodPolizas, year, activePeriod, customInpcEntries)
      : rawFixedAssetsData;

  const resicoCapResult =
    isResicoPm && fixedAssetsData
      ? evaluateResicoPmInvestmentCap(fixedAssetsData.assets, year)
      : null;

  return {
    companyId, year, onFeedback, activePeriod, isResicoPm, assertWritable, queryClient,
    affectableAccounts, rawFixedAssetsData, loadingAssets, isErrorAssets, errorAssets,
    refetchAssets, customInpcEntries, hasDepPolizaThisPeriod, fixedAssetsData,
    resicoCapResult
  };
}
