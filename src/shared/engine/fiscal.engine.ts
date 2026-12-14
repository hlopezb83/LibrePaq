import type { FiscalWorkpaperResponse, TaxParametersRecord } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import { roundArt20Cff } from './sat-dyp-formatter';
import { computeProvisionalIsr } from './fiscal-provisional-isr';
export { calculateResicoPfRate } from './fiscal-provisional-isr';
import { computeUsdPosition } from './fiscal-usd-position';
export { type UsdMonetaryItemInput } from './fiscal-usd-position';
import { type FiscalWorkpaperInput } from './fiscal-workpaper-input';

export {
  buildDepreciationPolizaPlan,
  computeFixedAssetWithDepreciation
} from './fixed-assets.engine';

export { computeFiscalWorkpaperFromTrialBalance } from './fiscal-trial-balance.engine';

export {
  computeUpdatedFiscalLossesCents,
  type CustomInpcLossInput,
  type FiscalLossUpdateInput
} from './fiscal-params-carryforward.helper';

export function advanceCarryforwardTaxParameters(
  currentParams: TaxParametersRecord,
  priorWorkpaper: FiscalWorkpaperResponse,
  nextPeriodo: number
): TaxParametersRecord {
  const isResicoPf =
    priorWorkpaper.company.regimenFiscal.slice(0, 3) === '626' &&
    priorWorkpaper.company.rfc.trim().length === 13;
  const priorIsrRoundedCents = roundArt20Cff(priorWorkpaper.isrProvisional.isrNetoAPagar) * 100;
  const nextPagosCents = isResicoPf
    ? 0
    : toCents(currentParams.pagosProvisionalesAnteriores) + priorIsrRoundedCents;
  const priorIvaRetEnteradoCents = Math.max(
    0,
    toCents(priorWorkpaper.ivaDefinitivo.ivaRetenidoPorPagar ?? 0)
  );
  return {
    ...currentParams,
    periodo: nextPeriodo,
    pagosProvisionalesAnteriores: fromCents(Math.max(0, nextPagosCents)),
    saldoFavorIvaAnterior: fromCents(Math.max(0, toCents(priorWorkpaper.ivaDefinitivo.saldoFavorIvaRemanente))),
    ivaRetenidoEnteradoMesAnterior: fromCents(priorIvaRetEnteradoCents),
    overrideIvaRetenidoEnterado: false
  };
}

/**
 * Fase 5: Cálculo de Papel de Trabajo Fiscal Día 17 (Pago Provisional ISR + IVA Definitivo + Fluctuación USD).
 */
export function computeFiscalWorkpaper(params: FiscalWorkpaperInput): FiscalWorkpaperResponse {
  const { company, ejercicio, periodo, parameters, ivaTrasladadoCobrado, ivaAcreditablePagado,
    isrRetenidoPorPagar, ivaRetenidoPorPagar, ivaRetenidoFavorPeriodo, usdCfdis } = params;

  const {
    regimenClave, esResico, ingresosAcumCents, ingresosMesCents, deduccionesMesCents,
    deduccionesAcumCents, cu, pagosPreviosCents, isrRetenidoAcreditableCents,
    utilidadFiscalEstimadaCents, perdidasAplicadasCents, ptuDeducibleCents, baseGravableIsrCents,
    tasaIsrPct, isrCausadoCents, isrNetoAPagarCents
  } = computeProvisionalIsr(params);

  // Determinación Definitiva de IVA (Art. 5-D LIVA) + IVA Retenido Enterado M-1 (Art. 5-IV LIVA)
  const ivaCobradoCents = toCents(ivaTrasladadoCobrado);
  const ivaPagadoBaseCents = toCents(ivaAcreditablePagado);
  const rawIvaRetEnteradoAntCents = Math.max(0, toCents(parameters.ivaRetenidoEnteradoMesAnterior ?? 0));
  const prorationFactor = Math.max(0, Math.min(1, params.ivaBreakdown?.prorationFactor ?? 1));
  const ivaRetEnteradoAntCents =
    prorationFactor < 1 && !parameters.overrideIvaRetenidoEnterado
      ? Math.round(rawIvaRetEnteradoAntCents * prorationFactor)
      : rawIvaRetEnteradoAntCents;
  const ivaRetEnteradoNoAcredCents = rawIvaRetEnteradoAntCents - ivaRetEnteradoAntCents;
  const ivaPagadoCents = ivaPagadoBaseCents + ivaRetEnteradoAntCents;
  const ivaRetenidoCents = toCents(ivaRetenidoPorPagar);
  const ivaRetenidoFavorCents = toCents(ivaRetenidoFavorPeriodo ?? 0);
  const saldoFavorAnteriorCents = Math.max(0, toCents(parameters.saldoFavorIvaAnterior));
  const actosGravados16Cents =
    params.ivaBreakdown &&
    (params.ivaBreakdown.base16 > 0 || params.ivaBreakdown.base8 > 0 || params.ivaBreakdown.base0 > 0)
      ? toCents(params.ivaBreakdown.base16)
      : Math.round(ivaCobradoCents / 0.16);

  const ivaBrutoMesCents = ivaCobradoCents - ivaPagadoCents - ivaRetenidoFavorCents;
  const ivaACargoBrutoCents = Math.max(0, ivaBrutoMesCents);
  const saldoFavorIvaMesCents = ivaBrutoMesCents < 0 ? Math.abs(ivaBrutoMesCents) : 0;
  const ivaAcreditableSaldoFavorAplicadoCents = Math.min(ivaACargoBrutoCents, saldoFavorAnteriorCents);
  const ivaNetoAPagarCents = ivaACargoBrutoCents - ivaAcreditableSaldoFavorAplicadoCents;
  const saldoFavorRemanenteCents =
    saldoFavorIvaMesCents + (saldoFavorAnteriorCents - ivaAcreditableSaldoFavorAplicadoCents);

  // Fluctuación Cambiaria USD (NIF B-15: solo partidas monetarias vigentes PPD / insolutas)
  const {
    tcDof, netUsdCents, bookMxnCents, validUsdCount, closingDofMxnCents, diffCambiariaCents,
    tcPromedio
  } = computeUsdPosition(parameters, usdCfdis);

  const retIsrEnterarCents = toCents(isrRetenidoPorPagar);
  const totalDia17Cents =
    isrNetoAPagarCents + ivaNetoAPagarCents + retIsrEnterarCents + ivaRetenidoCents;

  return {
    company,
    ejercicio,
    periodo,
    parameters,
    isrProvisional: {
      regimenClave,
      esResico,
      ingresosPeriodo: fromCents(ingresosMesCents),
      ingresosAcumuladosEjercicio: fromCents(ingresosAcumCents),
      deduccionesAutorizadasPeriodo: fromCents(deduccionesMesCents),
      deduccionesAcumuladasEjercicio: fromCents(deduccionesAcumCents),
      coeficienteUtilidadAplicado: cu,
      ptuPagadaAplicada: fromCents(ptuDeducibleCents),
      utilidadFiscalEstimada: fromCents(utilidadFiscalEstimadaCents),
      perdidasFiscalesAplicadas: fromCents(perdidasAplicadasCents),
      baseGravableIsr: fromCents(baseGravableIsrCents),
      tasaIsrPct,
      isrCausado: fromCents(isrCausadoCents),
      pagosProvisionalesPrevios: fromCents(pagosPreviosCents),
      isrRetenidoPeriodo: fromCents(isrRetenidoAcreditableCents),
      ...(params.isrRetenidoMesActual !== undefined
        ? { isrRetenidoMesActual: fromCents(Math.max(0, toCents(params.isrRetenidoMesActual))) }
        : {}),
      isrNetoAPagar: fromCents(isrNetoAPagarCents)
    },
    ivaDefinitivo: {
      actosGravadosCobrado16: fromCents(actosGravados16Cents),
      ivaTrasladadoCobrado: fromCents(ivaCobradoCents),
      ivaAcreditablePagado: fromCents(ivaPagadoCents),
      ivaRetenidoPorPagar: fromCents(ivaRetenidoCents),
      ivaRetenidoAcreditable: fromCents(ivaRetenidoFavorCents),
      ...(ivaRetEnteradoAntCents > 0
        ? { ivaRetenidoEnteradoMesAnterior: fromCents(ivaRetEnteradoAntCents) }
        : {}),
      ...(ivaRetEnteradoNoAcredCents > 0
        ? { ivaRetenidoEnteradoNoAcreditable: fromCents(ivaRetEnteradoNoAcredCents) }
        : {}),
      saldoFavorIvaAcreditable: fromCents(ivaAcreditableSaldoFavorAplicadoCents),
      saldoFavorIvaAnteriorDisponible: fromCents(saldoFavorAnteriorCents),
      saldoFavorIvaAplicado: fromCents(ivaAcreditableSaldoFavorAplicadoCents),
      saldoFavorIvaMes: fromCents(saldoFavorIvaMesCents),
      ivaNetoAPagar: fromCents(ivaNetoAPagarCents),
      saldoFavorIvaRemanente: fromCents(saldoFavorRemanenteCents)
    },
    fluctuacionCambiaria: {
      cfdisUsdCount: validUsdCount,
      saldoMonedaExtranjeraUsd: fromCents(netUsdCents),
      tipoCambioPromedioRegistro: tcPromedio,
      tipoCambioDofCierre: tcDof,
      valuacionLibrosMxn: fromCents(bookMxnCents),
      valuacionCierreDofMxn: fromCents(closingDofMxnCents),
      diferenciaCambiariaMxn: fromCents(diffCambiariaCents),
      tipoDiferencia:
        diffCambiariaCents > 0
          ? 'UTILIDAD_CAMBIARIA'
          : diffCambiariaCents < 0
            ? 'PERDIDA_CAMBIARIA'
            : 'SIN_CAMBIO'
    },
    resumenLineaCapturaSat: {
      isrProvisionalAPagar: fromCents(isrNetoAPagarCents),
      ivaDefinitivoAPagar: fromCents(ivaNetoAPagarCents),
      retencionesIsrPorEnterar: fromCents(retIsrEnterarCents),
      retencionesIvaPorEnterar: fromCents(ivaRetenidoCents),
      totalEstimadoDia17: fromCents(totalDia17Cents)
    },
    ...(params.cashBasisSummary ? { cashBasisSummary: params.cashBasisSummary } : {}),
    ...(params.resicoThresholdAlert ? { resicoThresholdAlert: params.resicoThresholdAlert } : {}),
    ...(params.ivaBreakdown ? { ivaBreakdown: params.ivaBreakdown } : {}),
    ...(params.retencionesDesglose ? { retencionesDesglose: params.retencionesDesglose } : {})
  };
}
