import type { AccountWithBalance, CfdiDocument, FixedAssetRecord } from '../types';
import {
  computeFixedAssetsCashBasisDeductionCents,
  isNonCfdiCashDeductionAccount
} from './fiscal-trial-balance.helper';
import type { CustomInpcInput } from './fiscal-trial-balance-assets.helper';
import { toCents } from './invariants-and-math';

/**
 * Deducciones de flujo no provenientes de CFDI (nómina, IMSS, depreciación fiscal) para regímenes
 * de flujo de efectivo PF/PM no RESICO PF. Si no hay `613` explícito, usa depreciación fiscal de
 * activos fijos (con INPC manual) o, sin activos, la cuenta contable `601-01-006`.
 */
export function computeNonCfdiCashDeductionsCents(params: {
  trialBalance: readonly AccountWithBalance[];
  egresosAccounts: readonly AccountWithBalance[];
  fixedAssets?: readonly FixedAssetRecord[];
  cfdis: readonly CfdiDocument[];
  ejercicio: number;
  periodo: number;
  customInpcEntries?: CustomInpcInput;
}): { periodoCents: number; acumCents: number } {
  const { trialBalance, egresosAccounts, fixedAssets, cfdis, ejercicio, periodo, customInpcEntries } = params;
  let periodoCents = 0;
  let acumCents = 0;
  let hasExplicit613Dep = false;
  for (const a of egresosAccounts) {
    if (!isNonCfdiCashDeductionAccount(a)) continue;
    const pCents = Math.max(0, toCents(a.periodCharges - a.periodCredits));
    const aCents = Math.max(0, toCents(a.nature === 'ACREEDORA' ? -a.finalBalance : a.finalBalance));
    if ((a.satGroupCode ?? '').startsWith('613') && (pCents > 0 || aCents > 0)) hasExplicit613Dep = true;
    periodoCents += pCents;
    acumCents += aCents;
  }
  if (hasExplicit613Dep) return { periodoCents, acumCents };
  const faDep = computeFixedAssetsCashBasisDeductionCents(fixedAssets, cfdis, ejercicio, periodo, customInpcEntries);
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
  return { periodoCents, acumCents };
}
