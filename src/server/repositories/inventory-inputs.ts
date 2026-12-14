import { computePurchasesFromTrialBalanceAccounts } from '../../shared/engine/cost-of-sales.engine';
import { computeTrialBalance } from './trial-balance.repo';

export function normalizeYear(ejercicio: number | undefined, fallback: number): number {
  if (ejercicio !== undefined && Number.isFinite(ejercicio) && ejercicio >= 2000 && ejercicio <= 2100) {
    return Math.round(ejercicio);
  }
  return fallback;
}

export function normalizePeriod(periodo: number | undefined, fallback: number): number {
  if (periodo !== undefined && Number.isFinite(periodo) && periodo >= 1 && periodo <= 13) {
    return Math.round(periodo);
  }
  return fallback;
}

/**
 * Calcula las compras netas del periodo sumando los movimientos netos
 * de las cuentas 501 / 502 / COSTOS en la balanza de comprobación.
 */
export function computePurchasesFromTrialBalance(
  companyId: string,
  ejercicio: number,
  periodo: number
): number {
  const trialBalance = computeTrialBalance(companyId, ejercicio, periodo);
  return computePurchasesFromTrialBalanceAccounts(trialBalance);
}
