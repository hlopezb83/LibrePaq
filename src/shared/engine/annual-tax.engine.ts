import type {
  AnnualInflationResult,
  AnnualTaxDetermination, AnnualTaxInputs, AnnualTaxRegimeType, AnnualTaxSummaryResponse
} from '../types/annual-tax.types';
import type { AccountWithBalance, CfdiDocument, Company } from '../types/core.types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import type { CustomInpcEntry, FiscalLossCarryforward, ThirdPartyRecord } from '../types';
import { getInpcMedioPeriodo } from '../sat-inpc-catalog';
import { calculateArt152AnnualPfIsr } from './art106-tax.engine';
import {
  computeAnnualInflation,
  resolveAnnualInpcPair,
  sumMonthlyIsrRetentionChargesCents,
  truncate4
} from './annual-tax-balances.helper';
import { sumMonthlyBankIsrRetentionChargesCents } from './annual-tax-inflation.helper';
import {
  calculateResicoPfAnnualIsr,
  getOfficialUmaAnual,
  summarizeLedgerAndReconcile
} from './annual-tax-reconcile.helper';
import { computeCashBasisFiscalSummary } from './cash-basis-fiscal.engine';
import { fromCents, toCents } from './invariants-and-math';

export { calculateArt152AnnualPfIsr, calculateResicoPfAnnualIsr, getOfficialUmaAnual, resolveAnnualInpcPair };

export interface AnnualTaxMonthlyBalance { periodo: number; accounts: readonly AccountWithBalance[]; }
export type AnnualMonthlyBalancesInput =
  | ReadonlyArray<AnnualTaxMonthlyBalance>
  | ReadonlyMap<number, readonly AccountWithBalance[]>
  | Record<number, readonly AccountWithBalance[]>;

export interface ComputeAnnualTaxParams {
  company: Company;
  ejercicio: number;
  trialBalance: readonly AccountWithBalance[];
  monthlyBalancesByPeriod: AnnualMonthlyBalancesInput;
  fixedAssetsFiscalDeduction: number;
  disposedAssetsNetBookValue?: number;
  paymentsProvisioned: number;
  inputs: Partial<AnnualTaxInputs>;
  perdidasFiscalesPendientes?: number;
  lossCarryforwards?: readonly FiscalLossCarryforward[];
  isrRetenidoAcreditable?: number;
  bankIsrRetenidoAcreditable?: number;
  cfdis?: readonly CfdiDocument[];
  rules?: readonly AccountingRuleRecord[];
  thirdParties?: readonly ThirdPartyRecord[];
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>;
}

function buildResolvedInputs(companyId: string, ejercicio: number, inflation: AnnualInflationResult, inputs: Partial<AnnualTaxInputs>): AnnualTaxInputs {
  const clean = (v?: number) => fromCents(Math.max(0, toCents(v)));
  return {
    companyId,
    ejercicio,
    inpcCierreAnterior: inflation.inpcCierreAnterior,
    inpcCierreActual: inflation.inpcCierreActual,
    cucaInicial: clean(inputs.cucaInicial),
    aportacionesCapital: clean(inputs.aportacionesCapital),
    reduccionesCapital: clean(inputs.reduccionesCapital),
    cufinInicial: clean(inputs.cufinInicial),
    dividendosPagados: clean(inputs.dividendosPagados),
    ptuPagadaAnterior: clean(inputs.ptuPagadaAnterior),
    noDeduciblesManual: clean(inputs.noDeduciblesManual),
    deduccionesPersonales: clean(inputs.deduccionesPersonales),
    ...(inputs.sueldos605Inputs !== undefined ? { sueldos605Inputs: inputs.sueldos605Inputs } : {}),
    updatedAt: inputs.updatedAt
  };
}

export function computeAnnualTaxSummary(params: ComputeAnnualTaxParams): AnnualTaxSummaryResponse {
  const { company, ejercicio, trialBalance, monthlyBalancesByPeriod, fixedAssetsFiscalDeduction, paymentsProvisioned, inputs } = params;
  const regimenClave = (company.regimenFiscal || '601').slice(0, 3);
  const esResico = regimenClave === '626';
  const isPf = company.rfc.trim().length === 13;
  const tipoRegimenAnual: AnnualTaxRegimeType = esResico && isPf ? 'PF_RESICO' : esResico ? 'PM_RESICO' : isPf ? 'PF_ART152' : 'PM_GENERAL';
  const applyInflationAdjustment = tipoRegimenAnual === 'PM_GENERAL';

  const rawInflation = computeAnnualInflation(
    ejercicio,
    monthlyBalancesByPeriod,
    trialBalance,
    inputs.inpcCierreAnterior,
    inputs.inpcCierreActual,
    params.customInpcEntries
  );
  const inflation: AnnualInflationResult = applyInflationAdjustment
    ? rawInflation
    : { ...rawInflation, tipo: 'NEUTRO', ajusteAcumulable: 0, ajusteDeducible: 0 };

  const rawUpdateFactor = inflation.inpcCierreAnterior > 0 && inflation.inpcCierreActual >= inflation.inpcCierreAnterior
    ? inflation.inpcCierreActual / inflation.inpcCierreAnterior
    : 1;
  const factorActualizacionInpc = Math.max(1, truncate4(rawUpdateFactor));
  const inpcJunio = getInpcMedioPeriodo(ejercicio, 6, params.customInpcEntries);
  const rawLossFactor = inflation.inpcCierreAnterior > 0 && inpcJunio >= inflation.inpcCierreAnterior
    ? inpcJunio / inflation.inpcCierreAnterior
    : 1;
  const factorActualizacionPerdidas = Math.max(1, truncate4(rawLossFactor));
  const resolvedInputs = buildResolvedInputs(company.id, ejercicio, inflation, inputs);
  const rawCashSummary =
    tipoRegimenAnual !== 'PM_GENERAL' && params.cfdis && params.cfdis.length > 0
      ? computeCashBasisFiscalSummary({
          company,
          ejercicio,
          periodo: 12,
          cfdis: params.cfdis,
          rules: params.rules,
          thirdParties: params.thirdParties
        })
      : null;
  const cashSummary = rawCashSummary?.hasCfdiCashActivity === true ? rawCashSummary : null;

  const { ingresosContablesCents, noDeduciblesManualCents, noDeducibles801Cents, ptuBaseOverrideCents, reconciliation } =
    summarizeLedgerAndReconcile({
      ejercicio,
      trialBalance,
      inflation,
      applyInflationAdjustment,
      applyPersonalDeductions: tipoRegimenAnual === 'PF_ART152',
      isPfResico: tipoRegimenAnual === 'PF_RESICO',
      fixedAssetsFiscalDeduction,
      disposedAssetsNetBookValue: params.disposedAssetsNetBookValue ?? 0,
      ptuPagadaAnterior: resolvedInputs.ptuPagadaAnterior,
      noDeduciblesManual: resolvedInputs.noDeduciblesManual,
      deduccionesPersonales: resolvedInputs.deduccionesPersonales ?? 0,
      perdidasPendientes: params.perdidasFiscalesPendientes ?? 0,
      factorActualizacionPerdidas,
      lossCarryforwards: params.lossCarryforwards,
      customInpcEntries: params.customInpcEntries,
      cashOverride: cashSummary
        ? {
            ingresosCents: toCents(cashSummary.ingresosAcumulados),
            deduccionesCents: toCents(cashSummary.deduccionesAcumuladas),
            isPfResico: tipoRegimenAnual === 'PF_RESICO'
          }
        : null
    });

  const resultadoFiscalCents = toCents(reconciliation.resultadoFiscal);
  const ingresosNominalesCents = Math.max(0, ingresosContablesCents);
  let tasaAplicablePct = 30.0;
  let isrAnualCausadoCents = Math.round(resultadoFiscalCents * 0.3);

  if (tipoRegimenAnual === 'PF_RESICO') {
    const resico = calculateResicoPfAnnualIsr(ingresosNominalesCents);
    tasaAplicablePct = resico.ratePct;
    isrAnualCausadoCents = resico.isrCents;
  } else if (tipoRegimenAnual === 'PF_ART152') {
    const pf = calculateArt152AnnualPfIsr(resultadoFiscalCents, ejercicio);
    tasaAplicablePct = pf.effectiveRatePct;
    isrAnualCausadoCents = pf.isrCents;
  }

  const pagosPreviosCents = Math.max(0, toCents(paymentsProvisioned));
  const cashRetCents = cashSummary ? toCents(cashSummary.isrRetenidoFavorAcumulado ?? 0) : 0;
  const tbRetChargesCents =
    params.isrRetenidoAcreditable !== undefined
      ? 0
      : sumMonthlyIsrRetentionChargesCents(monthlyBalancesByPeriod);
  const bankRetChargesCents =
    tipoRegimenAnual === 'PF_RESICO'
      ? 0
      : params.bankIsrRetenidoAcreditable !== undefined
        ? Math.max(0, toCents(params.bankIsrRetenidoAcreditable))
        : sumMonthlyBankIsrRetentionChargesCents(monthlyBalancesByPeriod);
  const isrRetenidoCents =
    Math.max(toCents(params.isrRetenidoAcreditable ?? 0), cashRetCents, tbRetChargesCents) +
    bankRetChargesCents;
  const isrCargoFavorCents = isrAnualCausadoCents - pagosPreviosCents - isrRetenidoCents;
  const ptuBaseCents = ptuBaseOverrideCents ?? Math.max(0, toCents(reconciliation.utilidadFiscalAntesPtu));
  const utilidadFiscalCents = toCents(reconciliation.utilidadFiscal);

  const cucaActualizadaCents = Math.round(toCents(resolvedInputs.cucaInicial) * factorActualizacionInpc);
  const cucaFinalCents = Math.max(0, cucaActualizadaCents + toCents(resolvedInputs.aportacionesCapital) - toCents(resolvedInputs.reduccionesCapital));
  const cufinActualizadaCents = Math.round(toCents(resolvedInputs.cufinInicial) * factorActualizacionInpc);
  const ufinCents =
    resultadoFiscalCents - isrAnualCausadoCents - noDeduciblesManualCents - noDeducibles801Cents;
  const cufinFinalCents =
    cufinActualizadaCents + ufinCents - toCents(resolvedInputs.dividendosPagados);

  const determination: AnnualTaxDetermination = {
    regimenClave, tipoRegimenAnual,
    ingresosNominales: fromCents(ingresosNominalesCents),
    tasaAplicablePct,
    isrAnualCausado: fromCents(isrAnualCausadoCents),
    pagosProvisionalesEfectuados: fromCents(pagosPreviosCents),
    isrRetenidoAcreditable: fromCents(isrRetenidoCents),
    isrAnualCargoFavor: fromCents(isrCargoFavorCents),
    isrACargo: isrCargoFavorCents > 0 ? fromCents(isrCargoFavorCents) : 0,
    isrAFavor: isrCargoFavorCents < 0 ? fromCents(Math.abs(isrCargoFavorCents)) : 0,
    ptuBase: fromCents(ptuBaseCents),
    ptuPorPagar10Pct: fromCents(Math.round(ptuBaseCents * 0.1)),
    nuevoCoeficienteUtilidad:
      tipoRegimenAnual === 'PM_GENERAL' && utilidadFiscalCents > 0 && ingresosNominalesCents > 0
        ? truncate4(utilidadFiscalCents / ingresosNominalesCents)
        : 0,
    factorActualizacionInpc,
    cucaActualizada: fromCents(cucaActualizadaCents),
    cucaFinal: fromCents(cucaFinalCents),
    cufinActualizada: fromCents(cufinActualizadaCents),
    ufinDelEjercicio: fromCents(ufinCents),
    cufinFinal: fromCents(cufinFinalCents)
  };

  return { company, ejercicio, inputs: resolvedInputs, inflation, reconciliation, determination };
}
