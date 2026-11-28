import type { AccountWithBalance, CfdiDocument, FixedAssetRecord } from '../types';
import {
  computeFixedAssetsCashBasisDeductionCents,
  isNonCfdiCashDeductionAccount
} from './fiscal-trial-balance.helper';
import type { CustomInpcInput } from './fiscal-trial-balance-assets.helper';
import { toCents } from './invariants-and-math';

function isAccruedSuaOrIsnExpenseAccount(a: AccountWithBalance): boolean {
  const sat = (a.satGroupCode ?? '').trim();
  if (
    ['601-01-007', '601-01-008', '601-01-011', '601-02-001', '601-02-002', '601-26-001', '601-58-001'].includes(a.code) ||
    ['601.26', '601.27', '601.28', '601.29', '601.58'].includes(sat)
  ) {
    return true;
  }
  return /imss|infonavit|\bsar\b|\brcv\b|\bisn\b|impuesto sobre n[oó]mina|cuota.*patron/i.test(a.name.toLowerCase());
}

function isPaidSuaOrIsnLiabilityAccount(a: AccountWithBalance): boolean {
  if (!a.isAffectable) return false;
  if (a.code === '211-01-002' || a.code === '213-01-004') return true;
  return (a.satGroupCode ?? '').trim() === '213.04';
}

/**
 * Deducciones de flujo no provenientes de CFDI (SUA/IMSS/ISN efectivamente pagados en pasivos
 * 211-01-002/213-01-004, IVA no acreditable 601-01-012 y depreciación fiscal) para regímenes
 * de flujo de efectivo PF/PM no RESICO PF.
 */
export function computeNonCfdiCashDeductionsCents(params: {
  trialBalance: readonly AccountWithBalance[];
  egresosAccounts: readonly AccountWithBalance[];
  fixedAssets?: readonly FixedAssetRecord[];
  cfdis: readonly CfdiDocument[];
  ejercicio: number;
  periodo: number;
  customInpcEntries?: CustomInpcInput;
  regimenFiscal?: string;
  ytdSuaIsnPaidCharges?: number;
}): { periodoCents: number; acumCents: number; resicoPmCapWarning?: string } {
  const {
    trialBalance,
    egresosAccounts,
    fixedAssets,
    cfdis,
    ejercicio,
    periodo,
    customInpcEntries,
    regimenFiscal,
    ytdSuaIsnPaidCharges
  } = params;
  let periodoCents = 0;
  let acumCents = 0;
  let hasExplicit613Dep = false;
  for (const a of egresosAccounts) {
    if (!isNonCfdiCashDeductionAccount(a) || isAccruedSuaOrIsnExpenseAccount(a)) continue;
    const pCents = Math.max(0, toCents(a.periodCharges - a.periodCredits));
    const aCents = Math.max(0, toCents(a.nature === 'ACREEDORA' ? -a.finalBalance : a.finalBalance));
    if ((a.satGroupCode ?? '').startsWith('613') && (pCents > 0 || aCents > 0)) hasExplicit613Dep = true;
    periodoCents += pCents;
    acumCents += aCents;
  }
  let suaIsnPeriodCents = 0;
  for (const a of trialBalance) {
    if (!isPaidSuaOrIsnLiabilityAccount(a)) continue;
    suaIsnPeriodCents += Math.max(0, toCents(a.periodCharges));
  }
  periodoCents += suaIsnPeriodCents;
  acumCents += Math.max(suaIsnPeriodCents, ytdSuaIsnPaidCharges !== undefined ? toCents(ytdSuaIsnPaidCharges) : 0);
  if (hasExplicit613Dep) return { periodoCents, acumCents };
  const faDep = computeFixedAssetsCashBasisDeductionCents(
    fixedAssets,
    cfdis,
    ejercicio,
    periodo,
    customInpcEntries,
    regimenFiscal
  );
  if (faDep.hasEligibleAssets) {
    periodoCents += faDep.depPeriodCents;
    acumCents += faDep.depAcumCents;
  } else if (!fixedAssets || fixedAssets.length === 0) {
    const accDep = trialBalance.find((a) => a.isAffectable && a.code === '601-01-006');
    if (accDep) {
      periodoCents += Math.max(0, toCents(accDep.periodCharges - accDep.periodCredits));
      acumCents += Math.max(
        0,
        toCents(accDep.nature === 'ACREEDORA' ? -accDep.finalBalance : accDep.finalBalance)
      );
    }
  }
  return {
    periodoCents,
    acumCents,
    ...(faDep.resicoPmCapWarning ? { resicoPmCapWarning: faDep.resicoPmCapWarning } : {})
  };
}
