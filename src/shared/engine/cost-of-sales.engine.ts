import type { Account } from '../types/core.types';
import type { CostOfSalesPolizaMovementDraft, CostOfSalesPolizaPlan, InventoryMethod } from '../types/cost-of-sales.types';
import { assertAccountingInvariant, fromCents, toCents, validateDoubleEntryMovements } from './invariants-and-math';
export { type CostPolizaMovementInput, type ComputeCostOfSalesInput, computeCostOfSales, isPurchaseCostAccount, computePurchasesFromTrialBalanceAccounts, isInventoryAssetAccount, computePurchasesFromMovements, computeInventoryInputsFromMovements } from './cost-of-sales-inputs';
import { resolveCostOfSalesAccount, resolveInventoryOrPurchasesAccount, resolveCdmxPolizaDate } from './inventory-posting-accounts';

export interface BuildCostOfSalesPolizaInput {
  companyId: string;
  year: number;
  period: number;
  fecha?: string;
  costOfSales: number;
  accounts: readonly Account[];
  method?: InventoryMethod;
  initialInventory?: number;
  purchasesPeriod?: number;
  finalInventory?: number;
}

/**
 * Construye el borrador de Póliza de Diario de Costo de Ventas cuadrada (Debe = Haber)
 * cargando a Costo de Ventas (501-01-001 / COSTOS) y abonando a Inventarios (115-01-001 / fallback 501).
 */
export function buildCostOfSalesPolizaPlan(
  input: BuildCostOfSalesPolizaInput
): CostOfSalesPolizaPlan {
  const costCents = toCents(input.costOfSales);
  const useAnalyticalAdjustment =
    input.method === 'ANALITICO' &&
    input.initialInventory !== undefined &&
    input.finalInventory !== undefined;
  const initialCents = Math.max(0, toCents(input.initialInventory ?? 0));
  const finalCents = Math.max(0, toCents(input.finalInventory ?? 0));
  const purchasesCents = Math.max(0, toCents(input.purchasesPeriod ?? 0));

  if (useAnalyticalAdjustment) {
    assertAccountingInvariant(
      costCents > 0 || initialCents > 0 || finalCents > 0 || purchasesCents > 0,
      'ZERO_POLIZA_TOTAL',
      'El Costo de Ventas o los inventarios del periodo deben ser mayores a $0.00 para generar la póliza.'
    );
  } else {
    assertAccountingInvariant(
      costCents > 0,
      'ZERO_POLIZA_TOTAL',
      'El Costo de Ventas debe ser mayor a $0.00 para generar la póliza.'
    );
  }

  const costAcc = resolveCostOfSalesAccount(input.accounts);
  const invAcc = resolveInventoryOrPurchasesAccount(input.accounts, costAcc, input.method);
  const amount = fromCents(costCents);
  const periodLabel = `P${String(input.period).padStart(2, '0')}/${input.year}`;
  const referencia = `CV-${input.year}-${String(input.period).padStart(2, '0')}`;
  const resolvedFecha = resolveCdmxPolizaDate(input.year, input.period, input.fecha);

  let movements: CostOfSalesPolizaMovementDraft[];

  if (useAnalyticalAdjustment) {
    const availableCents = initialCents + purchasesCents;
    const effectiveFinalCents =
      input.purchasesPeriod !== undefined ? Math.min(finalCents, availableCents) : finalCents;

    assertAccountingInvariant(
      initialCents > 0 || effectiveFinalCents > 0,
      'ZERO_ANALYTICAL_ADJUSTMENT',
      'En método Analítico sin Inventario Inicial ni Inventario Final reconocible, las compras en 501 ya reflejan el Costo de Ventas.'
    );
    movements = [];
    if (initialCents > 0) {
      const initAmt = fromCents(initialCents);
      movements.push(
        {
          accountId: costAcc.id,
          accountCode: costAcc.code,
          accountName: costAcc.name,
          referencia,
          concepto: `Traspaso de Inventario Inicial a Costo de Ventas ${periodLabel}`,
          cargo: initAmt,
          abono: 0
        },
        {
          accountId: invAcc.id,
          accountCode: invAcc.code,
          accountName: invAcc.name,
          referencia,
          concepto: `Cancelación de Inventario Inicial ${periodLabel}`,
          cargo: 0,
          abono: initAmt
        }
      );
    }
    if (effectiveFinalCents > 0) {
      const finAmt = fromCents(effectiveFinalCents);
      movements.push(
        {
          accountId: invAcc.id,
          accountCode: invAcc.code,
          accountName: invAcc.name,
          referencia,
          concepto: `Reconocimiento de Inventario Final ${periodLabel}`,
          cargo: finAmt,
          abono: 0
        },
        {
          accountId: costAcc.id,
          accountCode: costAcc.code,
          accountName: costAcc.name,
          referencia,
          concepto: `Deducción de Inventario Final al Costo de Ventas ${periodLabel}`,
          cargo: 0,
          abono: finAmt
        }
      );
    }
  } else {
    movements = [
      {
        accountId: costAcc.id,
        accountCode: costAcc.code,
        accountName: costAcc.name,
        referencia,
        concepto: `Costo de ventas del periodo ${periodLabel}`,
        cargo: amount,
        abono: 0
      },
      {
        accountId: invAcc.id,
        accountCode: invAcc.code,
        accountName: invAcc.name,
        referencia,
        concepto: `Descarga de almacén / inventario ${periodLabel}`,
        cargo: 0,
        abono: amount
      }
    ];
  }

  const accById = new Map(input.accounts.map((a) => [a.id, a]));
  const { totalCargo, totalAbono } = validateDoubleEntryMovements(movements, accById);

  return {
    companyId: input.companyId,
    tipo: 'DIARIO',
    fecha: resolvedFecha,
    concepto: `Costo de Ventas del Periodo ${periodLabel} (LISR)`,
    origin: 'MANUAL',
    movements,
    totalCargo,
    totalAbono
  };
}
