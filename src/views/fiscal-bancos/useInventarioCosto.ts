import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { POLIZA_INVALIDATION_SCOPES } from '../../lib/poliza-invalidation-scopes';
import { inventoryClient } from '../../lib/inventory-client';
import { buildCostOfSalesPolizaPlan, computeCostOfSales } from '../../shared/engine/cost-of-sales.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { InventoryMethod } from '../../shared/types/cost-of-sales.types';
import { useSaldosInventario } from './useSaldosInventario';
import { parseNonNeg } from './useSaldosInventario';
export { parseNonNeg };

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

export function useInventarioCosto(params: Parameters<typeof useSaldosInventario>[0]) {
  const datos = useSaldosInventario(params);
  const {
    targetCompanyId, targetYear, targetPeriod, periodLabel, isLocked, notify, queryClient,
    data, isLoading, isError, error, refetch, refetchPolizas, resolvedAccounts, method,
    setMethod, initialInput, setInitialInput, purchasesInput, setPurchasesInput, finalInput,
    setFinalInput, isDirty, setIsDirty, confirmPoliza, setConfirmPoliza, purchasesFromBalance
  } = datos;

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
      const polizaPayload = buildCostOfSalesPolizaPayload({
        polizaPlan,
        targetYear,
        targetPeriod,
        previousPolizaId: null
      });
      const res = await inventoryClient.saveInventoryPeriodWithPoliza(targetCompanyId, {
        inventory: buildSavePayload(),
        poliza: polizaPayload,
        previousPolizaId: data?.polizaId ?? null
      });
      return { poliza: res.poliza, targetCompanyId, targetYear, targetPeriod };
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
