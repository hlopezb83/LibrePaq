import type { FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import { advanceCarryforwardTaxParameters } from './fiscal.engine';
import { fromCents, toCents } from './invariants-and-math';

/**
 * Fusiona los parámetros guardados de un periodo sobre el arrastre automático:
 * - Para `periodo <= 1`, respeta directamente los valores guardados.
 * - Para `periodo > 1`, conserva `coeficienteUtilidad`, `perdidasFiscalesPendientes`,
 *   `tipoCambioDofCierre` y `ptuPagadaEjercicio` del registro guardado, y solo
 *   sobrescribe `pagosProvisionalesAnteriores` / `saldoFavorIvaAnterior` cuando
 *   exista un override manual explícito (> 0) en el periodo.
 */
export function mergeSavedTaxParamsOntoCarryforward(
  carried: TaxParametersRecord,
  saved: TaxParametersRecord | undefined,
  targetPeriod: number
): TaxParametersRecord {
  if (!saved) return { ...carried, periodo: targetPeriod };
  if (targetPeriod <= 1) return { ...saved, periodo: targetPeriod };

  const pagosOverrideCents = toCents(saved.pagosProvisionalesAnteriores);
  const ivaOverrideCents = toCents(saved.saldoFavorIvaAnterior);
  return {
    ...carried,
    periodo: targetPeriod,
    coeficienteUtilidad: saved.coeficienteUtilidad,
    perdidasFiscalesPendientes: saved.perdidasFiscalesPendientes,
    tipoCambioDofCierre: saved.tipoCambioDofCierre,
    ptuPagadaEjercicio: saved.ptuPagadaEjercicio ?? carried.ptuPagadaEjercicio ?? 0,
    pagosProvisionalesAnteriores:
      pagosOverrideCents > 0
        ? fromCents(pagosOverrideCents)
        : carried.pagosProvisionalesAnteriores,
    saldoFavorIvaAnterior:
      ivaOverrideCents > 0
        ? fromCents(ivaOverrideCents)
        : carried.saldoFavorIvaAnterior
  };
}

/**
 * Normaliza los parámetros a persistir en `tax_parameters` para un periodo dado:
 * en `targetPeriod > 1`, guarda `pagosProvisionalesAnteriores` / `saldoFavorIvaAnterior`
 * únicamente cuando difieren del arrastre automático (override manual explícito);
 * en caso contrario almacena `0` para que futuras consultas recalculen el arrastre dinámicamente.
 */
export function buildPersistableTaxParams(params: {
  companyId: string;
  ejercicio: number;
  targetPeriod: number;
  input: Partial<Omit<TaxParametersRecord, 'companyId' | 'ejercicio'>>;
  autoCarried: TaxParametersRecord;
  existingSaved?: TaxParametersRecord;
}): TaxParametersRecord {
  const { companyId, ejercicio, targetPeriod, input, autoCarried, existingSaved } = params;
  const base = existingSaved
    ? mergeSavedTaxParamsOntoCarryforward(autoCarried, existingSaved, targetPeriod)
    : { ...autoCarried, periodo: targetPeriod };

  const resolveCarryField = (
    incoming: number | undefined,
    autoVal: number,
    existingVal: number | undefined
  ): number => {
    if (targetPeriod <= 1) {
      return incoming ?? existingVal ?? autoVal;
    }
    if (incoming === undefined) {
      return existingVal ?? 0;
    }
    return toCents(incoming) === toCents(autoVal) ? 0 : incoming;
  };

  return {
    companyId,
    ejercicio,
    periodo: targetPeriod,
    coeficienteUtilidad: input.coeficienteUtilidad ?? base.coeficienteUtilidad,
    perdidasFiscalesPendientes: input.perdidasFiscalesPendientes ?? base.perdidasFiscalesPendientes,
    pagosProvisionalesAnteriores: resolveCarryField(
      input.pagosProvisionalesAnteriores,
      autoCarried.pagosProvisionalesAnteriores,
      existingSaved?.pagosProvisionalesAnteriores
    ),
    saldoFavorIvaAnterior: resolveCarryField(
      input.saldoFavorIvaAnterior,
      autoCarried.saldoFavorIvaAnterior,
      existingSaved?.saldoFavorIvaAnterior
    ),
    tipoCambioDofCierre: input.tipoCambioDofCierre ?? base.tipoCambioDofCierre,
    ptuPagadaEjercicio: input.ptuPagadaEjercicio ?? base.ptuPagadaEjercicio ?? 0
  };
}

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
