import type { AccountWithBalance, CfdiDocument, Company, FixedAssetRecord, Poliza, TaxParametersRecord, ThirdPartyRecord } from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from './annual-tax-inflation.helper';
import { openInvoices } from './fiscal-pending-invoices';
import { computeCashBasisFiscalSummary } from './cash-basis-fiscal.engine';
import { hasUnpaidPpdInvoicesByDirection, isImss216Account, isIvaRetentionAccount, isPpdPendingRetentionAccount, resolveOpenUsdPpdCfdis } from './fiscal-trial-balance.helper';
import type { CustomInpcInput } from './fiscal-trial-balance-assets.helper';
import { fromCents, sumCents } from './invariants-and-math';

export interface PeriodWorkpaperInput {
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
}

export function resolveFiscalPeriodBasis(params: PeriodWorkpaperInput) {
  const { company, ejercicio, periodo, cfdis, rules, thirdParties, ytdBankIsrRetenidoCharges, periodPolizas } = params;
  const { trialBalance } = params;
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
    ? 0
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

  const portfolio = openInvoices(cfdis, ejercicio, periodo);
  const usdCfdis = resolveOpenUsdPpdCfdis(cfdis, ejercicio, periodo, portfolio);

  const polizaIdsInPeriod = periodPolizas ? new Set(periodPolizas.map((p) => p.id)) : undefined;

  const cashResult = computeCashBasisFiscalSummary({
    company, ejercicio, periodo, cfdis, polizaIdsInPeriod,
    baseContableDevengada: tbIngresosPeriodo, rules, thirdParties
  });
  const {
    hasUnpaidEmitidos: hasUnpaidPpdEmitidos,
    hasUnpaidRecibidos: hasUnpaidPpdRecibidos
  } = hasUnpaidPpdInvoicesByDirection(cfdis, ejercicio, periodo, portfolio);
  const useCashFlow =
    cfdis.length > 0 &&
    cashResult.isCashBasisRegime &&
    (cashResult.hasCfdiCashActivity || cashResult.hasUnpaidPpdInScope);
  return {
    trialBalance, esResicoPf, egresosAccounts, tbIngresosPeriodo, tbIngresosAcumulados,
    tbDeduccionesPeriodo, tbDeduccionesAcumuladas, ivaCobradoAccounts, ivaPagadoAccounts,
    retention216Accounts, accRetIvaList, accRetIsrList, isrRetenidoBancos, accIsrFavor,
    accIvaFavor, usdCfdis, polizaIdsInPeriod, cashResult, hasUnpaidPpdEmitidos,
    hasUnpaidPpdRecibidos, useCashFlow
  };
}
