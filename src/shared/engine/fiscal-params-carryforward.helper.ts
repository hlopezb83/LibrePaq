import type { FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import { advanceCarryforwardTaxParameters } from './fiscal.engine';
export { type FiscalLossUpdateInput, type CustomInpcLossInput, computeUpdatedFiscalLossesCents, applyInpcFiscalLossesIfUnset } from './fiscal-loss-indexation';
import { mergeSavedTaxParamsOntoCarryforward } from './fiscal-parameter-snapshot';
export { mergeSavedTaxParamsOntoCarryforward, buildPersistableTaxParams } from './fiscal-parameter-snapshot';

/**
 * Ejecuta el ciclo de arrastre dinámico de P01 hasta `targetPeriod` (sincronizado entre SQLite y Cloud).
 */
export async function resolveDynamicTaxParametersAsync(params: {
  periodo: number;
  byPeriod: ReadonlyMap<number, TaxParametersRecord>;
  fallback0: TaxParametersRecord;
  hasActivity: boolean;
  computeMonthWp: (m: number, paramsForMonth: TaxParametersRecord) => Promise<FiscalWorkpaperResponse>;
}): Promise<TaxParametersRecord> {
  const { periodo, byPeriod, fallback0, hasActivity, computeMonthWp } = params;
  if (periodo <= 0) return byPeriod.get(0) ?? fallback0;
  const p1 = mergeSavedTaxParamsOntoCarryforward(
    { ...fallback0, periodo: 1 },
    byPeriod.get(1),
    1
  );
  if (periodo === 1) return p1;

  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  let carried: TaxParametersRecord = p1;

  if (!hasActivity) {
    for (let m = 2; m <= cutoff; m += 1) {
      carried = mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(m), m);
    }
    return mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(periodo), periodo);
  }

  for (let m = 1; m <= cutoff; m += 1) {
    const monthParams = m === 1 ? p1 : mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(m), m);
    const wpM = await computeMonthWp(m, monthParams);
    carried = advanceCarryforwardTaxParameters(monthParams, wpM, m + 1);
  }
  return mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(periodo), periodo);
}

/**
 * Versión síncrona del ciclo de arrastre dinámico de P01 hasta `targetPeriod` (SQLite).
 */
export function resolveDynamicTaxParametersSync(params: {
  periodo: number;
  byPeriod: ReadonlyMap<number, TaxParametersRecord>;
  fallback0: TaxParametersRecord;
  hasActivity: boolean;
  computeMonthWp: (m: number, paramsForMonth: TaxParametersRecord) => FiscalWorkpaperResponse;
}): TaxParametersRecord {
  const { periodo, byPeriod, fallback0, hasActivity, computeMonthWp } = params;
  if (periodo <= 0) return byPeriod.get(0) ?? fallback0;
  const p1 = mergeSavedTaxParamsOntoCarryforward(
    { ...fallback0, periodo: 1 },
    byPeriod.get(1),
    1
  );
  if (periodo === 1) return p1;

  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  let carried: TaxParametersRecord = p1;

  if (!hasActivity) {
    for (let m = 2; m <= cutoff; m += 1) {
      carried = mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(m), m);
    }
    return mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(periodo), periodo);
  }

  for (let m = 1; m <= cutoff; m += 1) {
    const monthParams = m === 1 ? p1 : mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(m), m);
    const wpM = computeMonthWp(m, monthParams);
    carried = advanceCarryforwardTaxParameters(monthParams, wpM, m + 1);
  }
  return mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(periodo), periodo);
}
