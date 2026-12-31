import type { Account, FiscalWorkpaperResponse } from '../types';
import { assertAccountingInvariant, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { roundArt20Cff } from './sat-dyp-formatter';
import { type BuildExchangeFluctuationOptions, resolveFxMonetaryAccount, resolveUsdMonetaryTargets } from './fx-monetary-targets';
export { type ExchangeFluctuationMovementInput, type BuildExchangeFluctuationOptions } from './fx-monetary-targets';
import { type Iva118SubaccountSlot, pushMov, credit118Subaccounts } from './tax-provision-lines';
export { type Iva118SubaccountSlot, resolveIvaCobradoAccounts, resolveIvaPagadoAccounts, push208Subaccounts, credit118Subaccounts, push118WithCap } from './tax-provision-lines';

function appendFxLinePair(
  movements: AutoPolizaMovementDraft[],
  accMonetaria: Account,
  accUtilidad: Account,
  accPerdida: Account,
  lineDiffCents: number,
  referencia: string
): void {
  const absCents = Math.abs(lineDiffCents);
  if (absCents <= 0) return;
  const revalConcept = `Ajuste por revaluación cambiaria USD al cierre DOF (NIF B-15) · ${accMonetaria.code}`;
  if (lineDiffCents > 0) {
    pushMov(movements, accMonetaria, referencia, revalConcept, absCents, 0);
    pushMov(movements, accUtilidad, referencia, `Utilidad cambiaria devengada fin de mes · ${accMonetaria.code}`, 0, absCents);
  } else {
    pushMov(movements, accPerdida, referencia, `Pérdida cambiaria devengada fin de mes · ${accMonetaria.code}`, absCents, 0);
    pushMov(movements, accMonetaria, referencia, revalConcept, 0, absCents);
  }
}

export function buildExchangeFluctuationMovements(
  wp: FiscalWorkpaperResponse, accounts: readonly Account[], options?: BuildExchangeFluctuationOptions
): { movements: AutoPolizaMovementDraft[]; concept: string } {
  const tcDof = wp.fluctuacionCambiaria.tipoCambioDofCierre;
  assertAccountingInvariant(Number.isFinite(tcDof) && tcDof > 0, 'INVALID_TC_DOF', 'El Tipo de Cambio DOF de cierre debe ser mayor a cero.');
  const diffCents = toCents(wp.fluctuacionCambiaria.diferenciaCambiariaMxn);
  const { targets, usedExactMe } = resolveUsdMonetaryTargets(
    accounts, diffCents, wp.fluctuacionCambiaria.tipoCambioPromedioRegistro, tcDof, options
  );
  assertAccountingInvariant(
    usedExactMe ? targets.length > 0 : Math.abs(diffCents) > 0,
    'ZERO_EXCHANGE_DIFF',
    'No existe diferencia cambiaria USD por registrar con el Tipo de Cambio DOF actual.'
  );
  const accUtilidad = resolveFiscalAccount(accounts, 'UTILIDAD_CAMBIARIA');
  const accPerdida = resolveFiscalAccount(accounts, 'PERDIDA_CAMBIARIA');
  const tcStr = wp.fluctuacionCambiaria.tipoCambioDofCierre.toFixed(4);
  const referencia = `TC-DOF-${tcStr}`;
  const movements: AutoPolizaMovementDraft[] = [];
  if (targets.length > 0) {
    for (const target of targets) appendFxLinePair(movements, target.account, accUtilidad, accPerdida, target.diffCents, referencia);
  } else {
    const isNetPayable = toCents(wp.fluctuacionCambiaria.saldoMonedaExtranjeraUsd) < 0;
    appendFxLinePair(movements, resolveFxMonetaryAccount(accounts, isNetPayable), accUtilidad, accPerdida, diffCents, referencia);
  }
  return { movements, concept: `Póliza de Fluctuación Cambiaria USD (T.C. DOF $${tcStr})` };
}

export function appendIvaNoAcreditableMovements(
  movements: AutoPolizaMovementDraft[], accounts: readonly Account[], slots118: Iva118SubaccountSlot[],
  accIvaPagadoFallback: Account, enforce118Cap: boolean, ivaNoAcreditableCents: number, periodo: number
): void {
  if (ivaNoAcreditableCents <= 0) return;
  const accGastoIvaNoAcred =
    accounts.find((a) => a.isAffectable && a.code === '601-01-012') ??
    accounts.find((a) => a.isAffectable && /iva\s*no\s*acreditable/i.test(a.name)) ??
    accounts.find((a) => a.isAffectable && a.satGroupCode === '601.56') ??
    resolveFiscalAccount(accounts, 'HONORARIOS_SERVICIOS');
  const noAcredTransferred = credit118Subaccounts(
    movements, slots118, accIvaPagadoFallback, ivaNoAcreditableCents, enforce118Cap,
    `IVA-M${periodo}`, 'Cancelación de IVA no acreditable por prorrateo Art. 5 LIVA'
  );
  if (noAcredTransferred > 0) {
    pushMov(movements, accGastoIvaNoAcred, `IVA-M${periodo}`, 'IVA no acreditable por prorrateo Art. 5 LIVA (Gasto deducible Art. 28 LISR)', noAcredTransferred, 0);
  }
}

export function computeTaxPayable(rawCents: number, applyArt20: boolean) {
  const payableCents = applyArt20 && rawCents > 0 ? roundArt20Cff(rawCents, { isCents: true }) * 100 : rawCents;
  const roundingDiff = payableCents - rawCents;
  assertAccountingInvariant(Math.abs(roundingDiff) <= 50, 'ART20_ROUNDING_EXCEEDED', 'Ajuste por redondeo Art. 20 CFF fuera de rango ±$0.50.');
  return { payableCents, roundingDiff };
}

export function pushTaxPayable(
  movements: AutoPolizaMovementDraft[], accounts: readonly Account[], account: Account,
  { payableCents, roundingDiff }: ReturnType<typeof computeTaxPayable>, tax: 'ISR' | 'IVA', referencia: string, concepto: string
): void {
  if (payableCents > 0) pushMov(movements, account, referencia, concepto, 0, payableCents);
  if (roundingDiff !== 0) {
    const accRound = resolveFiscalAccount(accounts, 'GASTO_NO_DEDUCIBLE');
    pushMov(movements, accRound, referencia, `Ajuste por redondeo fiscal Art. 20 CFF (${tax})`,
      roundingDiff > 0 ? roundingDiff : 0, roundingDiff < 0 ? Math.abs(roundingDiff) : 0);
  }
}
