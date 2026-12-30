import type { FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import { advanceCarryforwardTaxParameters } from './fiscal.engine';
export { type FiscalLossUpdateInput, type CustomInpcLossInput, computeUpdatedFiscalLossesCents, applyInpcFiscalLossesIfUnset } from './fiscal-loss-indexation';
import { mergeSavedTaxParamsOntoCarryforward } from './fiscal-parameter-snapshot';
export { mergeSavedTaxParamsOntoCarryforward, buildPersistableTaxParams } from './fiscal-parameter-snapshot';

export function mapTaxParamRow(
  companyId: string,
  ejercicio: number,
  periodo: number,
  row?: Record<string, unknown> | null
): TaxParametersRecord {
  return {
    companyId, ejercicio, periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: Number(row?.perdidas_fiscales_pendientes ?? 0),
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0),
    overridePagosAnteriores: Boolean(row?.override_pagos_anteriores),
    overrideSaldoFavorIva: Boolean(row?.override_saldo_favor_iva),
    overridePerdidasFiscales: Boolean(row?.override_perdidas_fiscales),
    ivaRetenidoEnteradoMesAnterior: Number(row?.iva_retenido_enterado_mes_anterior ?? 0),
    overrideIvaRetenidoEnterado: Boolean(row?.override_iva_retenido_enterado)
  };
}

export function carryforwardCutoff(periodo: number): number {
  return Math.max(1, Math.min(12, periodo - 1));
}

/** Los dos modos cargan los datos antes de calcular. Sin actividad solo se arrastran los parámetros guardados. */
export function resolveDynamicTaxParameters({
  periodo, byPeriod, fallback0, computeMonthWp
}: {
  periodo: number;
  byPeriod: ReadonlyMap<number, TaxParametersRecord>;
  fallback0: TaxParametersRecord;
  computeMonthWp?: (m: number, paramsForMonth: TaxParametersRecord) => FiscalWorkpaperResponse;
}): TaxParametersRecord {
  if (periodo <= 0) return byPeriod.get(0) ?? fallback0;
  let carried = mergeSavedTaxParamsOntoCarryforward({ ...fallback0, periodo: 1 }, byPeriod.get(1), 1);
  if (periodo === 1) return carried;

  const cutoff = carryforwardCutoff(periodo);
  for (let m = 1; m <= cutoff; m++) {
    if (m > 1) carried = mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(m), m);
    if (computeMonthWp) carried = advanceCarryforwardTaxParameters(carried, computeMonthWp(m, carried), m + 1);
  }
  return mergeSavedTaxParamsOntoCarryforward(carried, byPeriod.get(periodo), periodo);
}
