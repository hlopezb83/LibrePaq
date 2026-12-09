import type { FiscalLossCarryforward } from '../types/fiscal-annual.types';
import { toCents } from './invariants-and-math';

export interface Dia17SyncComparison {
  hasDiscrepancy: boolean;
  suggestedCents: number;
  deltaCents: number;
}

/**
 * Suma el saldo remanente disponible (en centavos) de todas las pérdidas fiscales por amortizar.
 */
export function computeAvailableLossCarryforwardCents(
  losses: ReadonlyArray<FiscalLossCarryforward>
): number {
  let total = 0;
  for (const item of losses) {
    const remaining = Number(item.remainingAmount);
    if (Number.isFinite(remaining) && remaining > 0) {
      total += toCents(remaining);
    }
  }
  return total;
}

/**
 * Compara las pérdidas fiscales capturadas en Día 17 vs. las disponibles en Declaración Anual.
 */
export function computeDia17LossDiscrepancy(
  capturedCents: number,
  availableCents: number
): Dia17SyncComparison {
  const safeCaptured = Math.max(0, Math.round(capturedCents));
  const safeAvailable = Math.max(0, Math.round(availableCents));
  const deltaCents = safeAvailable - safeCaptured;
  return {
    hasDiscrepancy: Math.abs(deltaCents) >= 1,
    suggestedCents: safeAvailable,
    deltaCents
  };
}

/**
 * Compara los pagos provisionales acumulados en Día 17 vs. los reflejados en Declaración Anual.
 */
export function computeAnnualProvisionalPaymentsSync(
  dia17PagosPreviosCents: number,
  annualCapturedCents: number
): Dia17SyncComparison {
  const safeDia17 = Math.max(0, Math.round(dia17PagosPreviosCents));
  const safeAnnual = Math.max(0, Math.round(annualCapturedCents));
  const deltaCents = safeDia17 - safeAnnual;
  return {
    hasDiscrepancy: Math.abs(deltaCents) >= 1,
    suggestedCents: safeDia17,
    deltaCents
  };
}
