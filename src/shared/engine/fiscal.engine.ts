import type {
  CfdiDocument,
  Company,
  FiscalWorkpaperResponse,
  TaxParametersRecord
} from '../types';
import { SAFETY_BOUNDS } from '../sat-constants';
import { fromCents, toCents } from './invariants-and-math';
import { calculateArt106PfIsr } from './art106-tax.engine';
import { roundArt20Cff } from './sat-dyp-formatter';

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

/**
 * Determina la tasa mensual progresiva de ISR RESICO Personas Físicas (Art. 113-E LISR).
 */
export function calculateResicoPfRate(monthlyRevenueCents: number): number {
  const rev = monthlyRevenueCents / 100;
  if (rev <= 25000) return 1.0;
  if (rev <= 50000) return 1.1;
  if (rev <= 83333.33) return 1.5;
  if (rev <= 208333.33) return 2.0;
  return 2.5;
}

export interface UsdMonetaryItemInput {
  total: number;
  saldoInsolutoUsd?: number;
  tipoCambio: number;
  direction: 'EMITIDO' | 'RECIBIDO';
  metodoPago?: 'PUE' | 'PPD';
  statusSat?: 'VIGENTE' | 'CANCELADO';
  tipoComprobante?: CfdiDocument['tipoComprobante'];
}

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
export function computeFiscalWorkpaper(params: {
  company: Company;
  ejercicio: number;
  periodo: number;
  parameters: TaxParametersRecord;
  ingresosPeriodo: number;
  ingresosAcumuladosEjercicio: number;
  deduccionesAutorizadasPeriodo: number;
  deduccionesAcumuladasEjercicio?: number;
  ivaTrasladadoCobrado: number;
  ivaAcreditablePagado: number;
  isrRetenidoPorPagar: number;
  ivaRetenidoPorPagar: number;
  isrRetenidoFavorPeriodo: number;
  isrRetenidoMesActual?: number;
  ivaRetenidoFavorPeriodo?: number;
  usdCfdis: readonly UsdMonetaryItemInput[];
  cashBasisSummary?: FiscalWorkpaperResponse['cashBasisSummary'];
  resicoThresholdAlert?: FiscalWorkpaperResponse['resicoThresholdAlert'];
  ivaBreakdown?: FiscalWorkpaperResponse['ivaBreakdown'];
  retencionesDesglose?: FiscalWorkpaperResponse['retencionesDesglose'];
}): FiscalWorkpaperResponse {
  const {
    company,
    ejercicio,
    periodo,
    parameters,
    ingresosPeriodo,
    ingresosAcumuladosEjercicio,
    deduccionesAutorizadasPeriodo,
    ivaTrasladadoCobrado,
    ivaAcreditablePagado,
    isrRetenidoPorPagar,
    ivaRetenidoPorPagar,
    isrRetenidoFavorPeriodo,
    ivaRetenidoFavorPeriodo,
    usdCfdis
  } = params;

  const regimenClave = company.regimenFiscal.slice(0, 3);
  const esResico = regimenClave === '626';
  const isPersonaFisica = company.rfc.trim().length === 13;

  const ingresosAcumCents = toCents(ingresosAcumuladosEjercicio);
  const ingresosMesCents = toCents(ingresosPeriodo);
  const deduccionesMesCents = toCents(deduccionesAutorizadasPeriodo);
  const deduccionesAcumCents = toCents(
    params.deduccionesAcumuladasEjercicio !== undefined
      ? params.deduccionesAcumuladasEjercicio
      : deduccionesAutorizadasPeriodo
  );
  const cu = Math.max(0, Math.min(1, parameters.coeficienteUtilidad));
  const perdidasDisponiblesCents = toCents(parameters.perdidasFiscalesPendientes);
  const pagosPreviosCents = toCents(parameters.pagosProvisionalesAnteriores);
  const ptuPagadaCents = Math.max(0, toCents(parameters.ptuPagadaEjercicio ?? 0));
  const isrRetenidoAcreditableCents = toCents(isrRetenidoFavorPeriodo);
  const effectiveMes = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const mesPagoPtu = Math.max(1, Math.min(12, Math.trunc(parameters.mesPagoPtu ?? (isPersonaFisica ? 6 : 5))));

  let utilidadFiscalEstimadaCents = 0;
  let perdidasAplicadasCents = 0;
  let ptuDeducibleCents = 0;
  let baseGravableIsrCents = 0;
  let tasaIsrPct = 30.0;
  let isrCausadoCents = 0;
  let isrNetoAPagarCents = 0;

  if (esResico && isPersonaFisica) {
    const positiveMesCents = Math.max(0, ingresosMesCents);
    utilidadFiscalEstimadaCents = positiveMesCents;
    perdidasAplicadasCents = 0;
    ptuDeducibleCents = 0;
    baseGravableIsrCents = positiveMesCents;
    tasaIsrPct = calculateResicoPfRate(positiveMesCents);
    isrCausadoCents = Math.round(baseGravableIsrCents * (tasaIsrPct / 100));
    isrNetoAPagarCents = Math.max(0, isrCausadoCents - isrRetenidoAcreditableCents);
  } else if (esResico && !isPersonaFisica) {
    ptuDeducibleCents = effectiveMes >= mesPagoPtu ? ptuPagadaCents : 0;
    utilidadFiscalEstimadaCents = Math.max(0, ingresosAcumCents - deduccionesAcumCents - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    tasaIsrPct = 30.0;
    isrCausadoCents = Math.round(baseGravableIsrCents * 0.30);
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  } else if (isPersonaFisica && !esResico) {
    ptuDeducibleCents = effectiveMes >= mesPagoPtu ? ptuPagadaCents : 0;
    utilidadFiscalEstimadaCents = Math.max(0, ingresosAcumCents - deduccionesAcumCents - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    const pfCalc = calculateArt106PfIsr(baseGravableIsrCents, periodo, ejercicio);
    tasaIsrPct = pfCalc.effectiveRatePct;
    isrCausadoCents = pfCalc.isrCents;
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  } else {
    ptuDeducibleCents =
      effectiveMes >= 5 ? Math.round((ptuPagadaCents * (effectiveMes - 4)) / 8) : 0;
    utilidadFiscalEstimadaCents = Math.max(0, Math.round(ingresosAcumCents * cu) - ptuDeducibleCents);
    perdidasAplicadasCents = Math.min(utilidadFiscalEstimadaCents, perdidasDisponiblesCents);
    baseGravableIsrCents = Math.max(0, utilidadFiscalEstimadaCents - perdidasAplicadasCents);
    tasaIsrPct = 30.0;
    isrCausadoCents = Math.round(baseGravableIsrCents * 0.30);
    isrNetoAPagarCents = Math.max(
      0,
      isrCausadoCents - pagosPreviosCents - isrRetenidoAcreditableCents
    );
  }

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
  const tcDof = parameters.tipoCambioDofCierre > 0 ? parameters.tipoCambioDofCierre : 19.85;
  let netUsdCents = 0;
  let bookMxnCents = 0;
  let grossUsdCents = 0;
  let grossBookMxnCents = 0;
  let validUsdCount = 0;
  const boundUsd = Math.min(usdCfdis.length, SAFETY_BOUNDS.MAX_BATCH_CFDI);

  for (let i = 0; i < boundUsd; i += 1) {
    const doc = usdCfdis[i];
    if (!doc) continue;
    if (doc.statusSat === 'CANCELADO') continue;
    if (doc.metodoPago !== undefined && doc.metodoPago !== 'PPD') continue;
    if (
      doc.tipoComprobante !== undefined &&
      doc.tipoComprobante !== 'I' &&
      doc.tipoComprobante !== 'E'
    ) {
      continue;
    }

    const creditNoteFlip = doc.tipoComprobante === 'E' ? -1 : 1;
    const sign = (doc.direction === 'EMITIDO' ? 1 : -1) * creditNoteFlip;
    const effectiveUsd = doc.saldoInsolutoUsd !== undefined ? doc.saldoInsolutoUsd : doc.total;
    const usdAmountCents = toCents(effectiveUsd);
    if (usdAmountCents <= 0) continue;
    const tcDoc = doc.tipoCambio > 1 ? doc.tipoCambio : 19.5;
    const mxnAmountCents = Math.round(usdAmountCents * tcDoc);
    netUsdCents += sign * usdAmountCents;
    bookMxnCents += sign * mxnAmountCents;
    grossUsdCents += Math.abs(usdAmountCents);
    grossBookMxnCents += Math.abs(mxnAmountCents);
    validUsdCount += 1;
  }

  const closingDofMxnCents = Math.round(netUsdCents * tcDof);
  const diffCambiariaCents = closingDofMxnCents - bookMxnCents;
  const tcPromedio =
    grossUsdCents > 0
      ? Number((grossBookMxnCents / grossUsdCents).toFixed(4))
      : Number(tcDof.toFixed(4));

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
