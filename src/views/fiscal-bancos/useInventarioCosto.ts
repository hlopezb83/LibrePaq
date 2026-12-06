import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { POLIZA_INVALIDATION_SCOPES } from '../../lib/poliza-invalidation-scopes';
import { inventoryClient } from '../../lib/inventory-client';
import {
  buildCostOfSalesPolizaPlan,
  computeCostOfSales,
  computeInventoryInputsFromMovements,
  computePurchasesFromMovements,
  type CostPolizaMovementInput
} from '../../shared/engine/cost-of-sales.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance } from '../../shared/types';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';

export function parseNonNeg(val: string): number {
  const n = Number.parseFloat(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function buildCostOfSalesPolizaPayload(params: {
  polizaPlan: NonNullable<ReturnType<typeof buildCostOfSalesPolizaPlan>>;
  targetYear: number;
  targetPeriod: number;
  previousPolizaId: string | null;
}) {
  const { polizaPlan, targetYear, targetPeriod, previousPolizaId } = params;
  return {
    ...(previousPolizaId ? { id: previousPolizaId } : {}),
    companyId: polizaPlan.companyId,
    tipo: polizaPlan.tipo,
    fecha: polizaPlan.fecha,
    concepto: polizaPlan.concepto,
    origin: polizaPlan.origin,
    ejercicio: targetYear,
    periodo: targetPeriod,
    systemJobKey: `COSTO_VENTAS:${targetYear}:${targetPeriod}`,
    movements: polizaPlan.movements.map(({ accountId, referencia, concepto, cargo, abono }) => ({
      accountId,
      referencia,
      concepto,
      cargo,
      abono
    }))
  };
}

export function useInventarioCosto(params: {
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

  const hasOverride = purchasesInput.trim() !== '';
  const effectivePurchases = hasOverride ? parseNonNeg(purchasesInput) : purchasesFromBalance;

  const liveCost = useMemo(
    () =>
      computeCostOfSales({
        initialInventory: parseNonNeg(initialInput),
        purchasesPeriod: effectivePurchases,
        finalInventory: parseNonNeg(finalInput)
      }),
    [initialInput, effectivePurchases, finalInput]
  );

  const exceedsAvailable = parseNonNeg(finalInput) > liveCost.availableMerchandise;
  const effectiveFinalInventory = fromCents(
    Math.min(toCents(parseNonNeg(finalInput)), toCents(liveCost.availableMerchandise))
  );
  const hasAnalyticalAdjustment =
    method === 'ANALITICO' &&
    (toCents(liveCost.initialInventory) > 0 || toCents(liveCost.finalInventory) > 0);

  const { polizaPlan, polizaError } = useMemo(() => {
    if (
      !targetCompanyId ||
      resolvedAccounts.length === 0 ||
      (toCents(liveCost.costOfSales) <= 0 && !hasAnalyticalAdjustment)
    ) {
      return { polizaPlan: null, polizaError: null };
    }
    try {
      const plan = buildCostOfSalesPolizaPlan({
        companyId: targetCompanyId,
        year: targetYear,
        period: targetPeriod,
        costOfSales: liveCost.costOfSales,
        accounts: resolvedAccounts,
        method,
        initialInventory: liveCost.initialInventory,
        purchasesPeriod: liveCost.purchasesPeriod,
        finalInventory: liveCost.finalInventory
      });
      return { polizaPlan: plan, polizaError: null };
    } catch (err) {
      return {
        polizaPlan: null,
        polizaError: err instanceof Error ? err.message : 'Error al preparar póliza.'
      };
    }
  }, [
    targetCompanyId,
    targetYear,
    targetPeriod,
    liveCost.costOfSales,
    liveCost.initialInventory,
    liveCost.purchasesPeriod,
    liveCost.finalInventory,
    method,
    resolvedAccounts,
    hasAnalyticalAdjustment
  ]);

  const buildSavePayload = (polizaId?: string | null) => ({
    ejercicio: targetYear,
    periodo: targetPeriod,
    initialInventory: parseNonNeg(initialInput),
    purchasesOverride: hasOverride ? parseNonNeg(purchasesInput) : null,
    finalInventory: effectiveFinalInventory,
    method,
    ...(polizaId !== undefined ? { polizaId } : {})
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (isLocked) throw new Error('Periodo bloqueado o modo solo lectura: no es posible guardar inventarios.');
      return inventoryClient.saveInventoryPeriod(targetCompanyId, buildSavePayload());
    },
    onSuccess: (updated) => {
      setIsDirty(false);
      queryClient.setQueryData(['inventory-cost', targetCompanyId, targetYear, targetPeriod], updated);
      notify(`Inventario y Costo de Ventas ${periodLabel} guardado.`);
    },
    onError: (err: Error) => notify(toFriendlyErrorMessage(err, 'No se pudo guardar el inventario.'), 'error')
  });

  const createPolizaMutation = useMutation({
    mutationFn: async () => {
      if (isLocked) {
        throw new Error('Periodo bloqueado o modo solo lectura: no es posible generar pólizas.');
      }
      if (!polizaPlan) throw new Error('No hay un borrador de póliza válido para registrar.');
      const previousPolizaId = data?.polizaId ?? null;
      const existingPeriodPoliza = previousPolizaId
        ? periodPolizas.find(
            (p) => p.id === previousPolizaId && p.ejercicio === targetYear && p.periodo === targetPeriod
          )
        : undefined;

      // Actualizar en sitio si la póliza previa pertenece al periodo; fallback a crear si no existe
      let poliza: { id: string; folio: number } | null = null;
      if (previousPolizaId && existingPeriodPoliza) {
        const updatePayload = buildCostOfSalesPolizaPayload({
          polizaPlan,
          targetYear,
          targetPeriod,
          previousPolizaId
        });
        try {
          const upd = await apiClient.updatePoliza(previousPolizaId, {
            tipo: updatePayload.tipo,
            fecha: updatePayload.fecha,
            periodo: targetPeriod,
            concepto: updatePayload.concepto,
            movements: updatePayload.movements
          });
          if (upd.updated) {
            poliza = { id: previousPolizaId, folio: existingPeriodPoliza.folio };
          }
        } catch (updErr) {
          const msg = updErr instanceof Error ? updErr.message.toLowerCase() : '';
          if (!msg.includes('no encontrad') && !msg.includes('not found') && !msg.includes('404')) {
            throw updErr;
          }
        }
      }

      if (!poliza) {
        poliza = await apiClient.createPoliza(
          buildCostOfSalesPolizaPayload({
            polizaPlan,
            targetYear,
            targetPeriod,
            previousPolizaId: null
          })
        );
      }

      try {
        await inventoryClient.saveInventoryPeriod(targetCompanyId, buildSavePayload(poliza.id));
      } catch (saveErr) {
        if (!previousPolizaId || poliza.id !== previousPolizaId) {
          await apiClient.deletePoliza(poliza.id).catch(() => {});
        } else if (existingPeriodPoliza) {
          await apiClient.updatePoliza(previousPolizaId, {
            tipo: existingPeriodPoliza.tipo, fecha: existingPeriodPoliza.fecha, periodo: existingPeriodPoliza.periodo,
            concepto: existingPeriodPoliza.concepto, cfdiUuid: existingPeriodPoliza.cfdiUuid ?? null,
            movements: existingPeriodPoliza.movements.map((m) => ({
              accountId: m.accountId, referencia: m.referencia, concepto: m.concepto,
              cargo: m.cargo, abono: m.abono, cfdiUuid: m.cfdiUuid ?? null, businessSegmentId: m.businessSegmentId ?? null
            }))
          }).catch(() => {});
        }
        throw saveErr;
      }

      if (previousPolizaId && previousPolizaId !== poliza.id) {
        try {
          await apiClient.deletePoliza(previousPolizaId);
        } catch (delErr) {
          const msg = delErr instanceof Error ? delErr.message.toLowerCase() : '';
          if (!msg.includes('no encontrad') && !msg.includes('not found')) {
            throw delErr;
          }
        }
      }
      return { poliza, targetCompanyId, targetYear, targetPeriod };
    },
    onSuccess: ({ poliza, targetCompanyId: cid, targetYear: y, targetPeriod: p }) => {
      setIsDirty(false);
      setConfirmPoliza(false);
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES, cid);
      void queryClient.invalidateQueries({ queryKey: ['inventory-cost', cid, y, p] });
      notify(`Póliza de Costo de Ventas (Diario #${poliza.folio}) registrada y cuadrada.`);
    },
    onError: (err: Error) => notify(toFriendlyErrorMessage(err, 'No se pudo registrar la póliza de costo.'), 'error')
  });

  const handleMethodChange = (nextMethod: InventoryMethod) => {
    setMethod(nextMethod);
    setIsDirty(true);
    setConfirmPoliza(false);
    void refetch();
    void refetchPolizas();
  };

  return {
    data,
    isLoading,
    isError,
    error,
    refetch,
    method,
    handleMethodChange,
    initialInput,
    setInitialInput,
    purchasesInput,
    setPurchasesInput,
    finalInput,
    setFinalInput,
    isDirty,
    setIsDirty,
    confirmPoliza,
    setConfirmPoliza,
    purchasesFromBalance,
    hasOverride,
    liveCost,
    exceedsAvailable,
    hasAnalyticalAdjustment,
    polizaPlan,
    polizaError,
    saveMutation,
    createPolizaMutation
  };
}
