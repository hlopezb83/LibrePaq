import type { AccountWithBalance, RetencionDesgloseItem } from '../types';
import { isIvaRetentionAccount, resolve216SatGroupCode } from './fiscal-trial-balance.helper';
import { appendCfdiRetencionesDesgloseFallback, computeNet216AccountCents, extract113PeriodDeductionsCents, extractIvaFavorPeriodDeductionsCents } from './fiscal-trial-balance-retentions.helper';
import { fromCents, toCents } from './invariants-and-math';
import { type PeriodWorkpaperInput, resolveFiscalPeriodBasis } from './fiscal-period-basis';

export function resolvePeriodRetentions(params: PeriodWorkpaperInput, basis: ReturnType<typeof resolveFiscalPeriodBasis>) {
  const { ejercicio, periodo, cfdis, thirdParties, ytdIsrRetenidoCharges, periodPolizas } = params;
  const {
    esResicoPf, retention216Accounts, accRetIvaList, accRetIsrList, accIsrFavor, accIvaFavor,
    polizaIdsInPeriod, cashResult, hasUnpaidPpdEmitidos, useCashFlow
  } = basis;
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
  return {
    isrRetenidoFavorPeriodo, isrRetenidoMesActual, ivaRetenidoFavorPeriodo, isrRetenidoPorPagar,
    ivaRetenidoPorPagar, retencionesDesglose
  };
}
