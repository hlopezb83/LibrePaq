import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { inventoryClient } from '../../lib/inventory-client';
import { computeInventoryInputsFromMovements, computePurchasesFromMovements, type CostPolizaMovementInput } from '../../shared/engine/cost-of-sales.engine';
import type { AccountWithBalance } from '../../shared/types';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';

export function parseNonNeg(val: string): number {
  const n = Number.parseFloat(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function useSaldosInventario(params: {
  targetCompanyId: string;
  targetYear: number;
  targetPeriod: number;
  periodLabel: string;
  accountsProp?: AccountWithBalance[];
  isLocked: boolean;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const { targetCompanyId, targetYear, targetPeriod, periodLabel, accountsProp, isLocked, notify } = params;
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['inventory-cost', targetCompanyId, targetYear, targetPeriod],
    queryFn: () => inventoryClient.getInventoryPeriod(targetCompanyId, targetYear, targetPeriod),
    enabled: Boolean(targetCompanyId)
  });

  const { data: fetchedAccounts = [] } = useQuery({
    queryKey: ['accounts', targetCompanyId, targetYear, targetPeriod],
    queryFn: () => apiClient.getAccounts(targetCompanyId, targetYear, targetPeriod),
    enabled: Boolean(targetCompanyId) && !(accountsProp && accountsProp.length > 0)
  });

  const { data: periodPolizas = [], refetch: refetchPolizas } = useQuery({
    queryKey: ['polizas', targetCompanyId, targetYear, targetPeriod],
    queryFn: () => apiClient.getPolizas(targetCompanyId, targetYear, targetPeriod),
    enabled: Boolean(targetCompanyId)
  });

  const resolvedAccounts = accountsProp && accountsProp.length > 0 ? accountsProp : fetchedAccounts;
  const [method, setMethod] = useState<InventoryMethod>('ANALITICO');
  const [initialInput, setInitialInput] = useState<string>('0');
  const [purchasesInput, setPurchasesInput] = useState<string>('');
  const [finalInput, setFinalInput] = useState<string>('0');
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [confirmPoliza, setConfirmPoliza] = useState<boolean>(false);

  const contextKey = `${targetCompanyId}::${targetYear}::${targetPeriod}`;
  const hydratedKeyRef = useRef<string>('');
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    setIsDirty(false);
    setConfirmPoliza(false);
  }, [contextKey]);

  useEffect(() => {
    if (!data) return;
    const keyChanged = hydratedKeyRef.current !== contextKey;
    if (!keyChanged && isDirtyRef.current) return;
    hydratedKeyRef.current = contextKey;
    setMethod(data.method);
    setInitialInput(String(data.initialInventory));
    setPurchasesInput(data.purchasesOverride !== null ? String(data.purchasesOverride) : '');
    setFinalInput(String(data.finalInventory));
    setIsDirty(false);
    setConfirmPoliza(false);
  }, [contextKey, data]);

  const flatPeriodMovs = useMemo<CostPolizaMovementInput[]>(
    () =>
      periodPolizas.flatMap((p) =>
        p.movements.map((m) => ({
          poliza_id: p.id,
          account_id: m.accountId,
          cargo: m.cargo,
          abono: m.abono,
          polizas: null
        }))
      ),
    [periodPolizas]
  );

  const purchasesFromBalance = useMemo(() => {
    if (data && method === data.method) return data.purchasesFromBalance;
    if (resolvedAccounts.length > 0) {
      return method === 'PERPETUO'
        ? computeInventoryInputsFromMovements(resolvedAccounts, flatPeriodMovs, data?.polizaId)
        : computePurchasesFromMovements(resolvedAccounts, flatPeriodMovs, data?.polizaId);
    }
    return data?.purchasesFromBalance ?? 0;
  }, [data, method, resolvedAccounts, flatPeriodMovs]);

  return {
    targetCompanyId, targetYear, targetPeriod, periodLabel, isLocked, notify, queryClient,
    data, isLoading, isError, error, refetch, refetchPolizas, resolvedAccounts, method,
    setMethod, initialInput, setInitialInput, purchasesInput, setPurchasesInput, finalInput,
    setFinalInput, isDirty, setIsDirty, confirmPoliza, setConfirmPoliza, purchasesFromBalance
  };
}
