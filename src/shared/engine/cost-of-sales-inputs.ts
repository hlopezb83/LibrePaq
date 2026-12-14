import type { Account, AccountWithBalance } from '../types/core.types';
import type { CostOfSalesComputation } from '../types/cost-of-sales.types';
import type { JoinedPolizaMovementInput } from './financial-reports.engine';
import { fromCents, toCents } from './invariants-and-math';

export type CostPolizaMovementInput = JoinedPolizaMovementInput & {
  poliza_id?: string;
};

export interface ComputeCostOfSalesInput {
  initialInventory: number;
  purchasesPeriod: number;
  finalInventory: number;
}

/**
 * Calcula el Costo de lo Vendido del periodo (Art. 39 LISR / método analítico):
 * Costo de Ventas = max(0, Inventario Inicial + Compras Netas - Inventario Final) en centavos exactos.
 */
export function computeCostOfSales(input: ComputeCostOfSalesInput): CostOfSalesComputation {
  const initialCents = Math.max(0, toCents(input.initialInventory));
  const purchasesCents = toCents(input.purchasesPeriod);
  const finalCents = Math.max(0, toCents(input.finalInventory));
  const availableCents = Math.max(0, initialCents + purchasesCents);
  const costCents = Math.max(0, initialCents + purchasesCents - finalCents);

  return {
    initialInventory: fromCents(initialCents),
    purchasesPeriod: fromCents(purchasesCents),
    availableMerchandise: fromCents(availableCents),
    finalInventory: fromCents(finalCents),
    costOfSales: fromCents(costCents)
  };
}

export function isPurchaseCostAccount(account: Pick<Account, 'isAffectable' | 'code' | 'satGroupCode' | 'type'>): boolean {
  if (!account.isAffectable) return false;
  const sat = account.satGroupCode ?? '';
  return (
    account.code.startsWith('501') ||
    account.code.startsWith('502') ||
    sat.startsWith('501') ||
    sat.startsWith('502') ||
    account.type === 'COSTOS'
  );
}

/**
 * Suma compras netas del periodo (cargos - abonos) desde la balanza de cuentas 501/502/COSTOS.
 */
export function computePurchasesFromTrialBalanceAccounts(
  trialBalance: readonly AccountWithBalance[]
): number {
  let netCents = 0;
  for (const acc of trialBalance) {
    if (!isPurchaseCostAccount(acc)) continue;
    netCents += toCents(acc.periodCharges) - toCents(acc.periodCredits);
  }
  return fromCents(Math.max(0, netCents));
}

export function isInventoryAssetAccount(
  account: Pick<Account, 'isAffectable' | 'code' | 'satGroupCode'>
): boolean {
  if (!account.isAffectable) return false;
  const sat = account.satGroupCode ?? '';
  return account.code.startsWith('115') || sat.startsWith('115');
}

/**
 * Suma compras netas del periodo (cargos - abonos) desde movimientos de póliza del periodo,
 * excluyendo la póliza de Costo de Ventas vinculada para evitar doble conteo circular.
 */
export function computePurchasesFromMovements(
  accounts: readonly Account[],
  movs: readonly CostPolizaMovementInput[],
  excludedPolizaId?: string | null
): number {
  const purchaseAccIds = new Set(accounts.filter(isPurchaseCostAccount).map((a) => a.id));
  let netCents = 0;
  for (const mov of movs) {
    if (excludedPolizaId && mov.poliza_id === excludedPolizaId) continue;
    if (!purchaseAccIds.has(mov.account_id)) continue;
    netCents += toCents(mov.cargo) - toCents(mov.abono);
  }
  return fromCents(Math.max(0, netCents));
}

/**
 * Suma entradas a Almacén (cargos en cuentas 115-*) para método de Inventarios Perpetuos,
 * excluyendo la póliza de Costo de Ventas vinculada.
 */
export function computeInventoryInputsFromMovements(
  accounts: readonly Account[],
  movs: readonly CostPolizaMovementInput[],
  excludedPolizaId?: string | null
): number {
  const invAccIds = new Set(accounts.filter(isInventoryAssetAccount).map((a) => a.id));
  let inputCents = 0;
  for (const mov of movs) {
    if (excludedPolizaId && mov.poliza_id === excludedPolizaId) continue;
    if (!invAccIds.has(mov.account_id)) continue;
    inputCents += toCents(mov.cargo) - toCents(mov.abono);
  }
  return fromCents(Math.max(0, inputCents));
}
