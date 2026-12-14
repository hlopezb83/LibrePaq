import { buildResicoAlert } from './cash-basis-fiscal.helper';
import { fromCents } from './invariants-and-math';
export { type Art5IvaClassification, classifyReceivedCfdiArt5, type Art5IvaBreakdown } from './cash-basis-article5';
import { type CashBasisFiscalParams, type CashBasisFiscalResult } from './cash-basis-contracts';
export { type Efos69bWarning, type CashBasisFiscalParams, type CashBasisFiscalResult } from './cash-basis-contracts';
import { accumulateCashFlows } from './cash-basis-activity';

export function computeCashBasisFiscalSummary(params: CashBasisFiscalParams): CashBasisFiscalResult {
  const { company, periodo, baseContableDevengada = 0 } = params;
  const regimenClave = company.regimenFiscal.slice(0, 3);
  const isPersonaFisica = company.rfc.trim().length === 13;
  const esResico = regimenClave === '626';
  const esResicoPf = esResico && isPersonaFisica;
  const isCashBasisRegime = esResico || isPersonaFisica;
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const {
    pueIngCents, repIngCents, ncIngCents, ingAcumCents, dedPerCents, dedAcumCents,
    retResico125Cents, isrRetFavorAcumCents, isrRetFavorMesCents, ivaRetFavorCents,
    ivaRetPagarCents, isrRetPagarCents, emB16, emI16, emB8, emI8, emB0, emBEx, emBNoObj, recIeps,
    recGravadoIvaCents, recExentoIvaCents, recMixtoOrDefaultIvaCents, hasEmitidosCashActivity,
    hasRecibidosCashActivity, hasPayrollCashActivity, hasUnpaidPpdInScope, efos69bWarnings
  } = accumulateCashFlows(params, esResicoPf, targetPeriod);

  const ingresosPeriodoCents = Math.max(0, pueIngCents + repIngCents - ncIngCents);
  const ingresosAcumMxn = fromCents(Math.max(0, ingAcumCents));
  const resicoThresholdAlert = buildResicoAlert(esResico, isPersonaFisica, ingresosAcumMxn);

  const gravadosCents = Math.max(0, emB16 + emB8 + emB0);
  const exentosCents = Math.max(0, emBEx);
  const noObjetoCents = Math.max(0, emBNoObj);
  const totalActosCents = gravadosCents + exentosCents + noObjetoCents;
  const prorationFactor = exentosCents > 0 || noObjetoCents > 0
    ? (totalActosCents > 0 ? Math.floor((gravadosCents / totalActosCents + 1e-12) * 10000) / 10000 : 0)
    : 1;
  const hasExemptActs = exentosCents > 0 || noObjetoCents > 0;
  const ivaIntactoCents = Math.max(0, recGravadoIvaCents + (hasExemptActs ? 0 : recMixtoOrDefaultIvaCents));
  const ivaMixtoSinCents = Math.max(0, hasExemptActs ? recMixtoOrDefaultIvaCents : 0);
  const ivaMixtoProrrateadoCents = Math.round(ivaMixtoSinCents * prorationFactor);
  const ivaExentoNoAcreditableCents = Math.max(0, recExentoIvaCents);
  const ivaSinCents = ivaIntactoCents + ivaMixtoSinCents;
  const ivaProrrateadoCents = ivaIntactoCents + ivaMixtoProrrateadoCents;

  return {
    isCashBasisRegime,
    hasCfdiCashActivity: hasEmitidosCashActivity || hasRecibidosCashActivity || hasPayrollCashActivity,
    hasEmitidosCashActivity,
    hasRecibidosCashActivity,
    hasPayrollCashActivity,
    hasUnpaidPpdInScope,
    ingresosPeriodo: fromCents(ingresosPeriodoCents),
    ingresosAcumulados: ingresosAcumMxn,
    deduccionesPeriodo: fromCents(Math.max(0, dedPerCents)),
    deduccionesAcumuladas: fromCents(Math.max(0, dedAcumCents)),
    ivaTrasladadoCobradoPeriodo: fromCents(Math.max(0, emI16 + emI8)),
    ivaAcreditablePagadoPeriodo: fromCents(ivaProrrateadoCents),
    ivaRetenidoFavorPeriodo: fromCents(Math.max(0, ivaRetFavorCents)),
    ivaRetenidoPorPagarPeriodo: fromCents(Math.max(0, ivaRetPagarCents)),
    isrRetenidoPorPagarPeriodo: fromCents(Math.max(0, isrRetPagarCents)),
    isrRetenidoFavorAcumulado: fromCents(Math.max(0, isrRetFavorAcumCents)),
    isrRetenidoFavorMesPeriodo: fromCents(Math.max(0, isrRetFavorMesCents)),
    cashBasisSummary: {
      isCashBasisRegime,
      baseContableDevengada,
      ingresosCobradosFlujo: fromCents(ingresosPeriodoCents),
      deduccionesPagadasFlujo: fromCents(Math.max(0, dedPerCents)),
      retencionResico125: fromCents(Math.max(0, retResico125Cents)),
      pueIngresos: fromCents(pueIngCents),
      repIngresos: fromCents(repIngCents),
      creditNotesRestados: fromCents(ncIngCents),
      ...(!esResicoPf ? { isrRetenidoFavorAcumulado: fromCents(Math.max(0, isrRetFavorAcumCents)) } : {})
    },
    resicoThresholdAlert,
    ivaBreakdown: {
      base16: fromCents(Math.max(0, emB16)),
      base8: fromCents(Math.max(0, emB8)),
      base0: fromCents(Math.max(0, emB0)),
      baseExento: fromCents(exentosCents),
      ...(noObjetoCents > 0 ? { baseNoObjeto: fromCents(noObjetoCents) } : {}),
      iepsAcreditable: fromCents(Math.max(0, recIeps)),
      prorationFactor,
      ivaAcreditableSinProrrateo: fromCents(ivaSinCents),
      ivaAcreditableProrrateado: fromCents(ivaProrrateadoCents)
    },
    art5IvaBreakdown: {
      ivaAcreditableIntacto: fromCents(ivaIntactoCents), ivaAcreditableMixtoSinProrrateo: fromCents(ivaMixtoSinCents),
      ivaAcreditableMixtoProrrateado: fromCents(ivaMixtoProrrateadoCents), ivaExentoNoAcreditable: fromCents(ivaExentoNoAcreditableCents)
    },
    efos69bWarnings
  };
}
