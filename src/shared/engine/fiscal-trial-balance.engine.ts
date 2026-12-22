import { reviewGrossIva } from './iva-retention-review';
import { normalizePostCloseP13Accounts } from './financial-reports-helpers';
import type { FiscalWorkpaperResponse } from '../types';
import { computeFiscalWorkpaper } from './fiscal.engine';
import { reconstructGrossIvaAfterProvision } from './fiscal-trial-balance.helper';
import { computeNonCfdiCashDeductionsCents } from './fiscal-trial-balance-cash-deductions.helper';
import { fromCents, toCents } from './invariants-and-math';
import { type PeriodWorkpaperInput, resolveFiscalPeriodBasis } from './fiscal-period-basis';
import { resolvePeriodRetentions } from './fiscal-period-retentions';

/**
 * Extrae saldos fiscales desde una balanza de comprobación y CFDIs usando reglas unificadas
 * (excluye cuentas 801, grupo SAT 611 ISR y 601-01-006 depreciación contable) para alimentar
 * computeFiscalWorkpaper con paridad exacta entre SQLite local y Supabase Cloud.
 * En regímenes de flujo de efectivo (RESICO / PF), prioriza ingresos cobrados y deducciones pagadas de CFDIs.
 */
export function computeFiscalWorkpaperFromTrialBalance(params: PeriodWorkpaperInput): FiscalWorkpaperResponse {
  const { company, ejercicio, periodo, parameters, cfdis, fixedAssets, ytdSuaIsnPaidCharges, periodPolizas, customInpcEntries } = params;
  // P0-07: en P13 con cierre anual las cuentas de resultados quedan en $0; se reconstruye el pre-cierre.
  const basis = resolveFiscalPeriodBasis({
    ...params, trialBalance: normalizePostCloseP13Accounts(params.trialBalance, periodo).accounts,
  });
  const {
    trialBalance, esResicoPf, egresosAccounts, tbIngresosPeriodo, tbIngresosAcumulados,
    tbDeduccionesPeriodo, tbDeduccionesAcumuladas, ivaCobradoAccounts, ivaPagadoAccounts,
    isrRetenidoBancos, usdCfdis, cashResult, hasUnpaidPpdEmitidos, hasUnpaidPpdRecibidos,
    useCashFlow
  } = basis;

  const { tbIvaCobrado, tbIvaPagado } = reconstructGrossIvaAfterProvision(
    trialBalance,
    ivaCobradoAccounts,
    ivaPagadoAccounts,
    periodPolizas
  );
  const prorationFactor = cashResult.ivaBreakdown.prorationFactor;
  const art5 = cashResult.art5IvaBreakdown;
  const exentoCents = toCents(art5.ivaExentoNoAcreditable);
  let ivaAcreditablePagado: number;
  if (useCashFlow && (cashResult.hasRecibidosCashActivity || hasUnpaidPpdRecibidos)) {
    ivaAcreditablePagado = cashResult.ivaAcreditablePagadoPeriodo;
  } else if (prorationFactor < 1 && cashResult.hasRecibidosCashActivity) {
    const tbIvaCents = toCents(tbIvaPagado);
    const intactoCents = toCents(art5.ivaAcreditableIntacto);
    const mixtoSinCents = toCents(art5.ivaAcreditableMixtoSinProrrateo);
    const nonCfdiCents = Math.max(0, tbIvaCents - (intactoCents + mixtoSinCents + exentoCents));
    ivaAcreditablePagado = fromCents(intactoCents + Math.round((mixtoSinCents + nonCfdiCents) * prorationFactor));
  } else if (prorationFactor < 1) {
    ivaAcreditablePagado = fromCents(Math.round(toCents(tbIvaPagado) * prorationFactor));
  } else if (cashResult.hasRecibidosCashActivity && exentoCents > 0) {
    ivaAcreditablePagado = fromCents(Math.max(0, toCents(tbIvaPagado) - exentoCents));
  } else {
    ivaAcreditablePagado = tbIvaPagado;
  }
  const tbSinExento =
    cashResult.hasRecibidosCashActivity && exentoCents > 0
      ? fromCents(Math.max(0, toCents(tbIvaPagado) - exentoCents))
      : tbIvaPagado;
  const effectiveIvaBreakdown = !useCashFlow
    ? {
        ...cashResult.ivaBreakdown,
        ivaAcreditableSinProrrateo: tbSinExento > 0 ? tbSinExento : cashResult.ivaBreakdown.ivaAcreditableSinProrrateo,
        ivaAcreditableProrrateado: ivaAcreditablePagado
      }
    : cashResult.ivaBreakdown;

  const ivaTrasladadoCobrado =
    useCashFlow && (cashResult.hasEmitidosCashActivity || hasUnpaidPpdEmitidos)
      ? cashResult.ivaTrasladadoCobradoPeriodo
      : tbIvaCobrado;

  const {
    isrRetenidoFavorPeriodo, isrRetenidoMesActual, ivaRetenidoFavorPeriodo, isrRetenidoPorPagar,
    ivaRetenidoPorPagar, retencionesDesglose
  } = resolvePeriodRetentions(params, basis);

  const includeNonCfdiPayrollAndDep = useCashFlow && !esResicoPf;
  const nonCfdiDed = includeNonCfdiPayrollAndDep
    ? computeNonCfdiCashDeductionsCents({
        trialBalance, egresosAccounts, fixedAssets, cfdis, ejercicio, periodo,
        customInpcEntries, regimenFiscal: company.regimenFiscal, ytdSuaIsnPaidCharges
      })
    : { periodoCents: 0, acumCents: 0 };
  const extraDedPeriodoCents = nonCfdiDed.periodoCents;
  const extraDedAcumCents = nonCfdiDed.acumCents;
  const cashDedPeriodo = fromCents(toCents(cashResult.deduccionesPeriodo) + extraDedPeriodoCents);
  const cashDedAcum = fromCents(toCents(cashResult.deduccionesAcumuladas) + extraDedAcumCents);
  const effectiveCashSummary =
    includeNonCfdiPayrollAndDep && extraDedPeriodoCents > 0
      ? { ...cashResult.cashBasisSummary, deduccionesPagadasFlujo: cashDedPeriodo }
      : cashResult.cashBasisSummary;

  const wp = computeFiscalWorkpaper({
    company, ejercicio, periodo, parameters,
    ingresosPeriodo: useCashFlow ? cashResult.ingresosPeriodo : tbIngresosPeriodo,
    ingresosAcumuladosEjercicio: useCashFlow ? cashResult.ingresosAcumulados : tbIngresosAcumulados,
    deduccionesAutorizadasPeriodo: useCashFlow ? cashDedPeriodo : tbDeduccionesPeriodo,
    deduccionesAcumuladasEjercicio: useCashFlow ? cashDedAcum : tbDeduccionesAcumuladas,
    ivaTrasladadoCobrado, ivaAcreditablePagado, isrRetenidoPorPagar, ivaRetenidoPorPagar,
    isrRetenidoFavorPeriodo: fromCents(toCents(isrRetenidoFavorPeriodo) + toCents(isrRetenidoBancos)),
    isrRetenidoMesActual, ivaRetenidoFavorPeriodo, usdCfdis,
    cashBasisSummary: effectiveCashSummary, resicoThresholdAlert: cashResult.resicoThresholdAlert,
    ivaBreakdown: effectiveIvaBreakdown, retencionesDesglose
  });
  wp.art5IvaBreakdown = cashResult.art5IvaBreakdown;
  if (isrRetenidoBancos > 0) {
    wp.isrProvisional.isrRetenidoBancos = isrRetenidoBancos;
  }
  const wpExt = wp as FiscalWorkpaperResponse & {
    efos69bWarnings?: typeof cashResult.efos69bWarnings;
    alerts?: string[];
    resicoPmCapWarning?: string;
  };
  const alerts: string[] = [];
  const gross = reviewGrossIva(cfdis, periodPolizas ?? []);
  if (gross.length) {
    wp.ivaDefinitivo.ivaBrutoPorRevisar = gross;
    alerts.push('Conciliar IVA bruto en 118 y retención en 216 antes de provisionar. Consulte el detalle en Día 17.');
  }
  if (cashResult.efos69bWarnings.length > 0) {
    wpExt.efos69bWarnings = cashResult.efos69bWarnings;
    alerts.push(...cashResult.efos69bWarnings.map((w) => w.message));
  }
  if (nonCfdiDed.resicoPmCapWarning) {
    wpExt.resicoPmCapWarning = nonCfdiDed.resicoPmCapWarning;
    alerts.push(nonCfdiDed.resicoPmCapWarning);
  }
  if (alerts.length > 0) wpExt.alerts = alerts;
  return wp;
}
