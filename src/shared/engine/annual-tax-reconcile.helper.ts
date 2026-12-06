import type { AnnualFiscalReconciliation, AnnualInflationResult } from '../types/annual-tax.types';
import type { AccountWithBalance } from '../types/core.types';
import type { CustomInpcEntry, FiscalLossCarryforward } from '../types';
import { computeArt57LossCarryforwards, pickEvalAccounts } from './annual-tax-balances.helper';
import { isNonCfdiCashDeductionAccount } from './fiscal-trial-balance.helper';
import { fromCents, toCents } from './invariants-and-math';

export function getOfficialUmaAnual(ejercicio: number): number {
  if (ejercicio >= 2026) return 42794.64;
  if (ejercicio === 2025) return 41273.52;
  if (ejercicio === 2024) return 39606.36;
  return 37844.40;
}

export function calculateResicoPfAnnualIsr(annualRevenueCents: number): { isrCents: number; ratePct: number } {
  if (annualRevenueCents <= 0) return { isrCents: 0, ratePct: 1.0 };
  const rev = annualRevenueCents / 100;
  let ratePct = 2.5;
  if (rev <= 300_000) ratePct = 1.0;
  else if (rev <= 600_000) ratePct = 1.1;
  else if (rev <= 1_000_000) ratePct = 1.5;
  else if (rev <= 2_500_000) ratePct = 2.0;
  return { isrCents: Math.round(annualRevenueCents * (ratePct / 100)), ratePct };
}

export function summarizeLedgerAndReconcile(params: {
  ejercicio: number;
  trialBalance: readonly AccountWithBalance[];
  inflation: AnnualInflationResult;
  applyInflationAdjustment: boolean;
  applyPersonalDeductions: boolean;
  isPfResico?: boolean;
  fixedAssetsFiscalDeduction: number;
  disposedAssetsNetBookValue?: number;
  ptuPagadaAnterior: number;
  noDeduciblesManual: number;
  deduccionesPersonales: number;
  perdidasPendientes: number;
  factorActualizacionPerdidas: number;
  lossCarryforwards?: readonly FiscalLossCarryforward[];
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>;
  cashOverride?: { ingresosCents: number; deduccionesCents: number; isPfResico: boolean } | null;
}): {
  ingresosContablesCents: number;
  noDeduciblesManualCents: number;
  noDeducibles801Cents: number;
  ptuBaseOverrideCents?: number;
  reconciliation: AnnualFiscalReconciliation;
} {
  let ingresosContablesCents = 0;
  let costosCents = 0;
  let gastosOpCents = 0;
  let isrContableCents = 0;
  let noDeducibles801Cents = 0;
  let depContableCents = 0;
  let nonCfdiImssIsnCents = 0;

  for (const acc of pickEvalAccounts(params.trialBalance)) {
    const balCents = toCents(acc.finalBalance);
    if (acc.type === 'INGRESOS') {
      ingresosContablesCents += (acc.nature === 'ACREEDORA' ? 1 : -1) * balCents;
    } else if (acc.type === 'COSTOS') {
      costosCents += (acc.nature === 'DEUDORA' ? 1 : -1) * balCents;
    } else if (acc.type === 'GASTOS') {
      const signedBal = (acc.nature === 'DEUDORA' ? 1 : -1) * balCents;
      const sat = acc.satGroupCode ?? '';
      const isNonDed801 =
        acc.code === '801-01-002' ||
        sat === '601.74' ||
        (acc.code.startsWith('801') &&
          !sat.startsWith('611') &&
          acc.code !== '801-01-001' &&
          !acc.name.toLowerCase().includes('isr'));
      const isIsr =
        !isNonDed801 &&
        (acc.code === '801-01-001' ||
          acc.code.startsWith('800') ||
          sat.startsWith('611') ||
          sat.startsWith('801') ||
          acc.code.startsWith('801'));
      if (isNonDed801) {
        noDeducibles801Cents += Math.max(0, signedBal);
      } else if (isIsr) {
        isrContableCents += Math.max(0, signedBal);
      } else {
        gastosOpCents += signedBal;
        if (acc.code.startsWith('601-01-006') || sat.startsWith('613')) depContableCents += Math.max(0, signedBal);
        // P1-01: misma clasificación que la conciliación mensual, excluyendo depreciación (ya en depContableCents).
        const isDepreciationLike =
          acc.code.startsWith('601-01-006') ||
          sat.startsWith('613') ||
          /depreciaci[oó]n|deducci[oó]n\s*(fiscal|de\s*inversiones)/i.test(acc.name);
        if (!isDepreciationLike && isNonCfdiCashDeductionAccount(acc)) {
          nonCfdiImssIsnCents += Math.max(0, signedBal);
        }
      }
    }
  }

  const utilidadContableCents =
    ingresosContablesCents - costosCents - gastosOpCents - isrContableCents - noDeducibles801Cents;
  const ajusteAcumCents = params.applyInflationAdjustment ? toCents(params.inflation.ajusteAcumulable) : 0;
  const ajusteDedCents = params.applyInflationAdjustment ? toCents(params.inflation.ajusteDeducible) : 0;
  const depFiscalCents = Math.max(0, toCents(params.fixedAssetsFiscalDeduction));
  const noDedManualCents = Math.max(0, toCents(params.noDeduciblesManual));
  const ptuPagadaCents = Math.max(0, toCents(params.ptuPagadaAnterior));
  const perdidasPendCents = Math.max(0, toCents(params.perdidasPendientes));
  const cashOv = params.cashOverride;
  const disposedNetBookCents = !cashOv ? Math.max(0, toCents(params.disposedAssetsNetBookValue ?? 0)) : 0;

  const dedContNoFiscCents =
    isrContableCents + depContableCents + noDedManualCents + noDeducibles801Cents + disposedNetBookCents;
  const dedFiscNoContCents = depFiscalCents + ajusteDedCents;
  const netCashDeductiblesCents = cashOv
    ? Math.max(0, cashOv.deduccionesCents + nonCfdiImssIsnCents - noDedManualCents)
    : 0;
  const utilidadFiscalAntesPtuCents = cashOv
    ? cashOv.isPfResico
      ? cashOv.ingresosCents
      : cashOv.ingresosCents - netCashDeductiblesCents - depFiscalCents
    : utilidadContableCents + ajusteAcumCents + dedContNoFiscCents - dedFiscNoContCents;
  const ptuBaseOverrideCents = cashOv?.isPfResico
    ? Math.max(0, cashOv.ingresosCents - netCashDeductiblesCents - depFiscalCents)
    : undefined;
  const isPfResico = Boolean(params.isPfResico ?? cashOv?.isPfResico);
  const utilidadFiscalCents = isPfResico
    ? utilidadFiscalAntesPtuCents
    : utilidadFiscalAntesPtuCents - ptuPagadaCents;
  const hasPerYearLosses = Boolean(params.lossCarryforwards && params.lossCarryforwards.length > 0);
  const art57 = hasPerYearLosses
    ? computeArt57LossCarryforwards(
        params.lossCarryforwards!,
        params.ejercicio,
        !isPfResico ? utilidadFiscalCents : 0,
        params.customInpcEntries
      )
    : null;
  const effectivePerdidasPendCents = art57 ? art57.pendientesNominalCents : perdidasPendCents;
  const perdidasActCents = art57 ? art57.actualizadasCents : Math.round(perdidasPendCents * params.factorActualizacionPerdidas);
  const perdidasAplicadasCents = art57
    ? !isPfResico && utilidadFiscalCents > 0
      ? art57.aplicadasCents
      : 0
    : !isPfResico && utilidadFiscalCents > 0
      ? Math.min(utilidadFiscalCents, perdidasActCents)
      : 0;
  const ingresosForCapCents = Math.max(0, cashOv ? cashOv.ingresosCents : ingresosContablesCents);
  const topePersonalCents = params.applyPersonalDeductions
    ? Math.min(
        Math.round(toCents(getOfficialUmaAnual(params.ejercicio)) * 5),
        Math.round(ingresosForCapCents * 0.15)
      )
    : 0;
  const remainingAfterLossCents =
    utilidadFiscalCents > 0 ? Math.max(0, utilidadFiscalCents - perdidasAplicadasCents) : 0;
  const dedPersonalAplicadasCents = params.applyPersonalDeductions
    ? Math.min(remainingAfterLossCents, Math.min(Math.max(0, toCents(params.deduccionesPersonales)), topePersonalCents))
    : 0;
  const resultadoFiscalCents = Math.max(0, remainingAfterLossCents - dedPersonalAplicadasCents);

  return {
    ingresosContablesCents: cashOv ? cashOv.ingresosCents : ingresosContablesCents,
    noDeduciblesManualCents: noDedManualCents,
    noDeducibles801Cents,
    ptuBaseOverrideCents,
    reconciliation: {
      utilidadContable: fromCents(utilidadContableCents),
      ingresosFiscalesNoContables: fromCents(ajusteAcumCents),
      deduccionesContablesNoFiscales: fromCents(dedContNoFiscCents),
      deduccionesFiscalesNoContables: fromCents(dedFiscNoContCents),
      isrContableProvisionado: fromCents(isrContableCents),
      depreciacionContable: fromCents(depContableCents),
      depreciacionFiscalInversiones: fromCents(depFiscalCents),
      noDeduciblesManual: fromCents(noDedManualCents),
      ptuPagadaEjercicio: fromCents(ptuPagadaCents),
      utilidadFiscalAntesPtu: fromCents(utilidadFiscalAntesPtuCents),
      utilidadFiscal: fromCents(utilidadFiscalCents),
      perdidasFiscalesPendientes: fromCents(effectivePerdidasPendCents),
      perdidasFiscalesActualizadas: fromCents(perdidasActCents),
      perdidasFiscalesAplicadas: fromCents(perdidasAplicadasCents),
      deduccionesPersonalesAplicadas: params.applyPersonalDeductions ? fromCents(dedPersonalAplicadasCents) : 0,
      deduccionesPersonalesTope: params.applyPersonalDeductions ? fromCents(topePersonalCents) : 0,
      resultadoFiscal: fromCents(resultadoFiscalCents)
    }
  };
}
