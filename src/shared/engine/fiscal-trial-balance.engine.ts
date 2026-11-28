import type {
  AccountWithBalance, CfdiDocument, Company, FiscalWorkpaperResponse,
  FixedAssetRecord, Poliza, RetencionDesgloseItem, TaxParametersRecord, ThirdPartyRecord
} from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from './annual-tax-inflation.helper';
import { computeCashBasisFiscalSummary } from './cash-basis-fiscal.engine';
import { computeFiscalWorkpaper } from './fiscal.engine';
import {
  hasUnpaidPpdInvoicesByDirection, isImss216Account, isIvaRetentionAccount,
  isPpdPendingRetentionAccount, reconstructGrossIvaAfterProvision,
  resolve216SatGroupCode, resolveOpenUsdPpdCfdis
} from './fiscal-trial-balance.helper';
import { computeNonCfdiCashDeductionsCents } from './fiscal-trial-balance-cash-deductions.helper';
import type { CustomInpcInput } from './fiscal-trial-balance-assets.helper';
import {
  appendCfdiRetencionesDesgloseFallback,
  computeNet216AccountCents, extract113PeriodDeductionsCents, extractIvaFavorPeriodDeductionsCents
} from './fiscal-trial-balance-retentions.helper';
import { normalizePostCloseP13Accounts } from './financial-reports-helpers';
import { fromCents, sumCents, toCents } from './invariants-and-math';

/**
 * Extrae saldos fiscales desde una balanza de comprobación y CFDIs usando reglas unificadas
 * (excluye cuentas 801, grupo SAT 611 ISR y 601-01-006 depreciación contable) para alimentar
 * computeFiscalWorkpaper con paridad exacta entre SQLite local y Supabase Cloud.
 * En regímenes de flujo de efectivo (RESICO / PF), prioriza ingresos cobrados y deducciones pagadas de CFDIs.
 */
export function computeFiscalWorkpaperFromTrialBalance(params: {
  company: Company;
  ejercicio: number;
  periodo: number;
  parameters: TaxParametersRecord;
  trialBalance: readonly AccountWithBalance[];
  cfdis: readonly CfdiDocument[];
  rules?: readonly AccountingRuleRecord[];
  thirdParties?: readonly ThirdPartyRecord[];
  fixedAssets?: readonly FixedAssetRecord[];
  ytdIsrRetenidoCharges?: number;
  ytdBankIsrRetenidoCharges?: number;
  ytdSuaIsnPaidCharges?: number;
  periodPolizas?: readonly Poliza[];
  customInpcEntries?: CustomInpcInput;
}): FiscalWorkpaperResponse {
  const {
    company, ejercicio, periodo, parameters, cfdis, rules, thirdParties,
    fixedAssets, ytdIsrRetenidoCharges, ytdBankIsrRetenidoCharges, ytdSuaIsnPaidCharges,
    periodPolizas, customInpcEntries
  } = params;
  // P0-07: en P13 con cierre anual las cuentas de resultados quedan en $0; se reconstruye el pre-cierre.
  const trialBalance = normalizePostCloseP13Accounts(params.trialBalance, periodo).accounts;
  const esResico = company.regimenFiscal.slice(0, 3) === '626';
  const isPersonaFisica = company.rfc.trim().length === 13;
  const esResicoPf = esResico && isPersonaFisica;
  const exclude402 = !esResico && !isPersonaFisica;

  const ingresosAccounts = trialBalance.filter(
    (a) =>
      a.isAffectable &&
      a.type === 'INGRESOS' &&
      !(exclude402 && (a.code.startsWith('402') || (a.satGroupCode ?? '').startsWith('402')))
  );
  const egresosAccounts = trialBalance.filter(
    (a) =>
      a.isAffectable &&
      (a.type === 'COSTOS' || a.type === 'GASTOS') &&
      !a.code.startsWith('801') &&
      !a.satGroupCode?.startsWith('801') &&
      !a.satGroupCode?.startsWith('611') &&
      a.code !== '601-01-006'
  );

  const tbIngresosPeriodo = fromCents(sumCents(ingresosAccounts.map((a) => a.periodCredits - a.periodCharges)));
  const tbIngresosAcumulados = fromCents(sumCents(ingresosAccounts.map((a) => (a.nature === 'DEUDORA' ? -a.finalBalance : a.finalBalance))));
  const tbDeduccionesPeriodo = fromCents(sumCents(egresosAccounts.map((a) => a.periodCharges - a.periodCredits)));
  const tbDeduccionesAcumuladas = fromCents(sumCents(egresosAccounts.map((a) => (a.nature === 'ACREEDORA' ? -a.finalBalance : a.finalBalance))));

  const ivaCobradoAccounts = trialBalance.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '208.02' || a.code.startsWith('208-02')) return false;
    return sat === '208.01' || sat.startsWith('208.01') || a.code.startsWith('208-01') || (sat.startsWith('208') && a.name.toLowerCase().includes('iva'));
  });
  const ivaPagadoAccounts = trialBalance.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '118.03' || a.code.startsWith('118-03')) return false;
    return sat === '118.01' || sat === '118.02' || a.code.startsWith('118-01') || a.code.startsWith('118-02') || (sat.startsWith('118') && a.name.toLowerCase().includes('iva'));
  });
  const retention216Accounts = trialBalance.filter(
    (a) =>
      a.isAffectable &&
      (a.code.startsWith('216') || (a.satGroupCode ?? '').startsWith('216')) &&
      !isImss216Account(a) &&
      !isPpdPendingRetentionAccount(a)
  );
  const accRetIvaList = retention216Accounts.filter(isIvaRetentionAccount);
  const accRetIsrList = retention216Accounts.filter((a) => !isIvaRetentionAccount(a));
  const bank113Accounts = trialBalance.filter(isBankIsrRetentionAccount);
  const tbBankIsrFallback = fromCents(
    sumCents(
      bank113Accounts.map((a) => Math.max(0, esResicoPf ? a.periodCharges : a.finalBalance > 0 ? a.finalBalance : a.periodCharges))
    )
  );
  const tbBankIsrMes = fromCents(sumCents(bank113Accounts.map((a) => Math.max(0, a.periodCharges))));
  const hasInitBank113 = bank113Accounts.some((a) => (a.initialBalance ?? 0) > 0);
  const isrRetenidoBancos = esResicoPf
    ? tbBankIsrMes
    : ytdBankIsrRetenidoCharges !== undefined
      ? Math.max(
          ytdBankIsrRetenidoCharges,
          tbBankIsrMes,
          hasInitBank113 ? fromCents(sumCents(bank113Accounts.map((a) => Math.max(0, a.finalBalance)))) : 0
        )
      : tbBankIsrFallback;
  const accIsrFavor = trialBalance.find(
    (a) =>
      !isBankIsrRetentionAccount(a) &&
      !isPendingCollection113Account(a) &&
      (a.code === '113-02-001' || a.satGroupCode === '113.02')
  );
  const accIvaFavor = trialBalance.find((a) => a.code === '113-01-002' && !isPendingCollection113Account(a));

  const usdCfdis = resolveOpenUsdPpdCfdis(cfdis, ejercicio, periodo);

  const polizaIdsInPeriod = periodPolizas ? new Set(periodPolizas.map((p) => p.id)) : undefined;

  const cashResult = computeCashBasisFiscalSummary({
    company, ejercicio, periodo, cfdis, polizaIdsInPeriod,
    baseContableDevengada: tbIngresosPeriodo, rules, thirdParties
  });
  const {
    hasUnpaidEmitidos: hasUnpaidPpdEmitidos,
    hasUnpaidRecibidos: hasUnpaidPpdRecibidos
  } = hasUnpaidPpdInvoicesByDirection(cfdis, ejercicio, periodo);
  const useCashFlow =
    cfdis.length > 0 &&
    cashResult.isCashBasisRegime &&
    (cashResult.hasCfdiCashActivity || cashResult.hasUnpaidPpdInScope);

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

  const has113Activity =
    accIsrFavor !== undefined &&
    (accIsrFavor.finalBalance > 0 || accIsrFavor.periodCharges > 0 || accIsrFavor.periodCredits > 0);
  const deductions113PeriodCents = extract113PeriodDeductionsCents(accIsrFavor, periodPolizas);
  const tbIsrMes = Math.max(0, fromCents(toCents(accIsrFavor?.periodCharges ?? 0) - deductions113PeriodCents));
  const hasInit113 = (accIsrFavor?.initialBalance ?? 0) > 0;
  const tbIsrYtd =
    ytdIsrRetenidoCharges !== undefined
      ? Math.max(ytdIsrRetenidoCharges, tbIsrMes, hasInit113 ? (accIsrFavor?.finalBalance ?? 0) : 0)
      : Math.max(tbIsrMes, accIsrFavor?.finalBalance ?? 0);
  const cfdiIsrFavorAcum =
    cashResult.cashBasisSummary.isrRetenidoFavorAcumulado ?? cashResult.isrRetenidoFavorAcumulado ?? 0;
  const cfdiIsrFavorMes =
    cashResult.isrRetenidoFavorMesPeriodo ?? cashResult.cashBasisSummary.retencionResico125;

  const isrRetenidoFavorPeriodo = esResicoPf
    ? useCashFlow
      ? cashResult.cashBasisSummary.retencionResico125 > 0
        ? cashResult.cashBasisSummary.retencionResico125
        : hasUnpaidPpdEmitidos
          ? 0
          : tbIsrMes
      : tbIsrMes
    : useCashFlow
      ? cfdiIsrFavorAcum > 0
        ? hasUnpaidPpdEmitidos
          ? cfdiIsrFavorAcum
          : Math.max(cfdiIsrFavorAcum, tbIsrYtd)
        : hasUnpaidPpdEmitidos
          ? 0
          : tbIsrYtd
      : tbIsrYtd;

  const rawIsrMes = esResicoPf
    ? isrRetenidoFavorPeriodo
    : useCashFlow
      ? cfdiIsrFavorMes > 0
        ? hasUnpaidPpdEmitidos
          ? cfdiIsrFavorMes
          : Math.max(cfdiIsrFavorMes, tbIsrMes)
        : hasUnpaidPpdEmitidos
          ? 0
          : tbIsrMes
      : tbIsrMes;
  const isrRetenidoMesActual = has113Activity
    ? fromCents(Math.min(toCents(rawIsrMes), Math.max(0, toCents(accIsrFavor!.finalBalance))))
    : rawIsrMes;

  const tbIvaFavor = Math.max(
    0,
    fromCents(
      toCents(accIvaFavor?.periodCharges ?? 0) - extractIvaFavorPeriodDeductionsCents(accIvaFavor, periodPolizas)
    )
  );
  const ivaRetenidoFavorPeriodo = useCashFlow
    ? cashResult.ivaRetenidoFavorPeriodo > 0
      ? cashResult.ivaRetenidoFavorPeriodo
      : hasUnpaidPpdEmitidos
        ? 0
        : tbIvaFavor
    : tbIvaFavor;

  const net216Cents = (a: AccountWithBalance) => computeNet216AccountCents(a, periodPolizas);
  const tbIsrPorPagar = fromCents(
    accRetIsrList.reduce((sum, a) => sum + net216Cents(a), 0)
  );
  const isrRetenidoPorPagar =
    useCashFlow &&
    (cashResult.hasRecibidosCashActivity || cashResult.hasPayrollCashActivity) &&
    tbIsrPorPagar === 0
      ? cashResult.isrRetenidoPorPagarPeriodo
      : tbIsrPorPagar;

  const tbIvaPorPagar = fromCents(
    accRetIvaList.reduce((sum, a) => sum + net216Cents(a), 0)
  );
  const ivaRetenidoPorPagar =
    useCashFlow && cashResult.hasRecibidosCashActivity && tbIvaPorPagar === 0
      ? cashResult.ivaRetenidoPorPagarPeriodo
      : tbIvaPorPagar;

  const retencionesDesglose: RetencionDesgloseItem[] = retention216Accounts
    .filter((a) => net216Cents(a) > 0)
    .map((a) => ({
      code: a.code, satGroupCode: resolve216SatGroupCode(a), name: a.name,
      tipo: isIvaRetentionAccount(a) ? 'IVA' : 'ISR', amount: fromCents(net216Cents(a))
    }));
  const needIsrFallback = !retencionesDesglose.some((r) => r.tipo === 'ISR') && isrRetenidoPorPagar > 0;
  const needIvaFallback = !retencionesDesglose.some((r) => r.tipo === 'IVA') && ivaRetenidoPorPagar > 0;
  appendCfdiRetencionesDesgloseFallback({
    retencionesDesglose, needIsrFallback, needIvaFallback, isrRetenidoPorPagar, ivaRetenidoPorPagar,
    cfdis, thirdParties, polizaIdsInPeriod, ejercicio, periodo
  });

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
    (wp.isrProvisional as typeof wp.isrProvisional & { isrRetenidoBancos?: number }).isrRetenidoBancos = isrRetenidoBancos;
  }
  const wpExt = wp as FiscalWorkpaperResponse & {
    efos69bWarnings?: typeof cashResult.efos69bWarnings;
    alerts?: string[];
    resicoPmCapWarning?: string;
  };
  const alerts: string[] = [];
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
