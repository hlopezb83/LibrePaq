import type { TaxParametersRecord } from '../types';
import { fromCents, toCents } from './invariants-and-math';

export function baseTaxParameters(
  companyId: string, ejercicio: number, periodo: number, row?: Record<string, unknown> | null
): TaxParametersRecord {
  return {
    companyId, ejercicio, periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: Number(row?.perdidas_fiscales_pendientes ?? 0),
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0)
  };
}

// El monitor y los respaldos sólo incluyen los importes, sin las marcas de captura manual.
export function mapTaxSnapshot(row: Record<string, unknown>): TaxParametersRecord {
  return baseTaxParameters(String(row.company_id), Number(row.ejercicio), Number(row.periodo ?? 0), row);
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
  if (!saved) return {
    ...carried, periodo: targetPeriod, ivaRetenidoEnteradoMesAnterior: 0, overrideIvaRetenidoEnterado: false
  };
  if (targetPeriod <= 1) return { ...saved, periodo: targetPeriod, verifiedIva: carried.verifiedIva };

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
      : 0,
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
  // Mantener el antecedente histórico sin permitir nuevas autorizaciones por esta vía.
  const ivaRetEntField = {
    value: existingSaved?.ivaRetenidoEnteradoMesAnterior ?? 0,
    override: Boolean(existingSaved?.overrideIvaRetenidoEnterado)
  };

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
