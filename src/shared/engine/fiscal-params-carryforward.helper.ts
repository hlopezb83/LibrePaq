import type { CustomInpcEntry, FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import type { FiscalLossCarryforward } from '../types/fiscal-annual.types';
import { calculateInpcFactor, getLatestPublishedInpc, getOfficialInpc } from '../sat-inpc-catalog';
import { advanceCarryforwardTaxParameters } from './fiscal.engine';
import { fromCents, toCents } from './invariants-and-math';

export type FiscalLossUpdateInput = Pick<
  FiscalLossCarryforward,
  'lossYear' | 'remainingAmount' | 'inpcFirstUpdateMonth' | 'inpcLastApplied'
>;

export type CustomInpcLossInput = ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>;

/**
 * Actualiza pérdidas fiscales pendientes de amortizar conforme al Art. 57 LISR
 * usando el factor de actualización INPC (truncado a 4 decimales, piso 1.0000),
 * regla de dos pasos cuando aplica `inpcFirstUpdateMonth` (mes 1..12) y caducidad de 10 años.
 */
export function computeUpdatedFiscalLossesCents(
  losses: readonly FiscalLossUpdateInput[],
  inpcTarget: number,
  ejercicio?: number,
  customInpcEntries?: CustomInpcLossInput
): number {
  let totalUpdatedCents = 0;

  for (const loss of losses) {
    const remainingCents = Math.max(0, toCents(loss.remainingAmount));
    if (remainingCents <= 0) continue;
    if (ejercicio !== undefined && ejercicio - loss.lossYear > 10) continue;

    if (loss.inpcLastApplied && loss.inpcLastApplied > 0) {
      const factor = calculateInpcFactor(loss.inpcLastApplied, inpcTarget);
      totalUpdatedCents += Math.round(remainingCents * factor);
      continue;
    }

    const rawFirstMonth = loss.inpcFirstUpdateMonth;
    const hasFirstMonth =
      rawFirstMonth !== undefined &&
      rawFirstMonth !== null &&
      rawFirstMonth >= 1 &&
      rawFirstMonth <= 12;

    if (hasFirstMonth) {
      const firstMonth = Math.trunc(rawFirstMonth);
      const inpcFirst = getOfficialInpc(loss.lossYear, firstMonth, customInpcEntries);
      const inpcDec = getOfficialInpc(loss.lossYear, 12, customInpcEntries);
      if (inpcFirst && inpcDec) {
        const factor1 = calculateInpcFactor(inpcFirst, inpcDec);
        const step1Cents = Math.round(remainingCents * factor1);
        const factor2 = calculateInpcFactor(inpcDec, inpcTarget);
        totalUpdatedCents += Math.round(step1Cents * factor2);
        continue;
      }
      const fallbackBase = inpcDec ?? inpcFirst ?? getLatestPublishedInpc(customInpcEntries);
      totalUpdatedCents += Math.round(remainingCents * calculateInpcFactor(fallbackBase, inpcTarget));
      continue;
    }

    const inpcBase =
      getOfficialInpc(loss.lossYear, 12, customInpcEntries) ??
      getLatestPublishedInpc(customInpcEntries);
    totalUpdatedCents += Math.round(remainingCents * calculateInpcFactor(inpcBase, inpcTarget));
  }

  return totalUpdatedCents;
}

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
  const ivaRetEntOverrideCents = toCents(saved.ivaRetenidoEnteradoMesAnterior ?? 0);
  const hasPagosOverride = saved.overridePagosAnteriores === true || pagosOverrideCents > 0;
  const hasIvaOverride = saved.overrideSaldoFavorIva === true || ivaOverrideCents > 0;
  const hasIvaRetEntOverride = saved.overrideIvaRetenidoEnterado === true || ivaRetEntOverrideCents > 0;
  const hasPerdidasOverride = saved.overridePerdidasFiscales === true;
  return {
    ...carried,
    periodo: targetPeriod,
    coeficienteUtilidad: saved.coeficienteUtilidad,
    perdidasFiscalesPendientes: hasPerdidasOverride
      ? saved.perdidasFiscalesPendientes
      : toCents(saved.perdidasFiscalesPendientes) > 0
        ? saved.perdidasFiscalesPendientes
        : carried.perdidasFiscalesPendientes,
    tipoCambioDofCierre: saved.tipoCambioDofCierre,
    ptuPagadaEjercicio: saved.ptuPagadaEjercicio ?? carried.ptuPagadaEjercicio ?? 0,
    pagosProvisionalesAnteriores: hasPagosOverride
      ? fromCents(Math.max(0, pagosOverrideCents))
      : carried.pagosProvisionalesAnteriores,
    saldoFavorIvaAnterior: hasIvaOverride
      ? fromCents(Math.max(0, ivaOverrideCents))
      : carried.saldoFavorIvaAnterior,
    ivaRetenidoEnteradoMesAnterior: hasIvaRetEntOverride
      ? fromCents(Math.max(0, ivaRetEntOverrideCents))
      : (carried.ivaRetenidoEnteradoMesAnterior ?? 0),
    overridePagosAnteriores: Boolean(saved.overridePagosAnteriores),
    overrideSaldoFavorIva: Boolean(saved.overrideSaldoFavorIva),
    overridePerdidasFiscales: hasPerdidasOverride,
    overrideIvaRetenidoEnterado: Boolean(saved.overrideIvaRetenidoEnterado)
  };
}

/**
 * Normaliza los parámetros a persistir en `tax_parameters` para un periodo dado:
 * en `targetPeriod > 1`, guarda `pagosProvisionalesAnteriores` / `saldoFavorIvaAnterior`
 * y marca `overridePagosAnteriores` / `overrideSaldoFavorIva` cuando el valor capturado
 * difiere del arrastre automático (incluyendo `$0.00` explícito); en caso contrario
 * almacena `0` y `false` para que futuras consultas recalculen el arrastre dinámicamente.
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
    existingVal: number | undefined,
    existingOverride: boolean | undefined,
    incomingOverride: boolean | undefined
  ): { value: number; override: boolean } => {
    if (targetPeriod <= 1) {
      return { value: incoming ?? existingVal ?? autoVal, override: false };
    }
    if (incoming === undefined) {
      if (incomingOverride === false) return { value: 0, override: false };
      return { value: existingVal ?? 0, override: Boolean(existingOverride) };
    }
    if (toCents(incoming) === toCents(autoVal)) {
      return { value: 0, override: false };
    }
    return { value: fromCents(Math.max(0, toCents(incoming))), override: true };
  };

  const pagosField = resolveCarryField(
    input.pagosProvisionalesAnteriores,
    autoCarried.pagosProvisionalesAnteriores,
    existingSaved?.pagosProvisionalesAnteriores,
    existingSaved?.overridePagosAnteriores,
    input.overridePagosAnteriores
  );
  const ivaField = resolveCarryField(
    input.saldoFavorIvaAnterior,
    autoCarried.saldoFavorIvaAnterior,
    existingSaved?.saldoFavorIvaAnterior,
    existingSaved?.overrideSaldoFavorIva,
    input.overrideSaldoFavorIva
  );
  const ivaRetEntField = resolveCarryField(
    input.ivaRetenidoEnteradoMesAnterior,
    autoCarried.ivaRetenidoEnteradoMesAnterior ?? 0,
    existingSaved?.ivaRetenidoEnteradoMesAnterior,
    existingSaved?.overrideIvaRetenidoEnterado,
    input.overrideIvaRetenidoEnterado
  );

  let perdidasValue: number;
  let overridePerdidas: boolean;
  if (input.overridePerdidasFiscales !== undefined) {
    overridePerdidas = Boolean(input.overridePerdidasFiscales);
    perdidasValue = input.perdidasFiscalesPendientes ?? base.perdidasFiscalesPendientes;
  } else if (input.perdidasFiscalesPendientes === undefined) {
    perdidasValue = base.perdidasFiscalesPendientes;
    overridePerdidas = Boolean(existingSaved?.overridePerdidasFiscales ?? base.overridePerdidasFiscales);
  } else if (toCents(input.perdidasFiscalesPendientes) === toCents(autoCarried.perdidasFiscalesPendientes)) {
    perdidasValue = input.perdidasFiscalesPendientes;
    overridePerdidas = false;
  } else {
    perdidasValue = fromCents(Math.max(0, toCents(input.perdidasFiscalesPendientes)));
    overridePerdidas = true;
  }

  return {
    companyId,
    ejercicio,
    periodo: targetPeriod,
    coeficienteUtilidad: input.coeficienteUtilidad ?? base.coeficienteUtilidad,
    perdidasFiscalesPendientes: perdidasValue,
    pagosProvisionalesAnteriores: pagosField.value,
    saldoFavorIvaAnterior: ivaField.value,
    ivaRetenidoEnteradoMesAnterior: ivaRetEntField.value,
    tipoCambioDofCierre: input.tipoCambioDofCierre ?? base.tipoCambioDofCierre,
    ptuPagadaEjercicio: input.ptuPagadaEjercicio ?? base.ptuPagadaEjercicio ?? 0,
    overridePagosAnteriores: pagosField.override,
    overrideSaldoFavorIva: ivaField.override,
    overridePerdidasFiscales: overridePerdidas,
    overrideIvaRetenidoEnterado: ivaRetEntField.override
  };
}

/**
 * CR-06 (Art. 57 LISR) + AL-03: actualiza pérdidas fiscales pendientes con INPC de cierre anterior (P01..P06)
 * o junio del ejercicio (P07..P13). Si `!parameters.overridePerdidasFiscales`, permite que P07-P12
 * actualicen pérdidas con INPC de junio aunque se hayan guardado parámetros en P01-P06.
 */
export function applyInpcFiscalLossesIfUnset(
  parameters: TaxParametersRecord,
  losses: readonly FiscalLossUpdateInput[],
  ejercicio: number,
  periodo: number,
  customInpcEntries?: CustomInpcLossInput
): TaxParametersRecord {
  if (losses.length === 0 || parameters.overridePerdidasFiscales) {
    return parameters;
  }
  if (periodo < 7 && toCents(parameters.perdidasFiscalesPendientes) > 0) {
    return parameters;
  }
  const targetRef = periodo >= 7 ? { year: ejercicio, month: 6 } : { year: ejercicio - 1, month: 12 };
  const inpcTarget =
    getOfficialInpc(targetRef.year, targetRef.month, customInpcEntries) ??
    getLatestPublishedInpc(customInpcEntries);
  const updatedCents = computeUpdatedFiscalLossesCents(losses, inpcTarget, ejercicio, customInpcEntries);
  return updatedCents > 0
    ? { ...parameters, perdidasFiscalesPendientes: fromCents(updatedCents) }
    : parameters;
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
