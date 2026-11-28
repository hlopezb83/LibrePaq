import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import { assertAccountingInvariant, fromCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { roundArt20Cff } from './sat-dyp-formatter';

export interface Iva118SubaccountSlot {
  account: Account;
  remainingCents: number;
}

function pushMov(
  movements: AutoPolizaMovementDraft[],
  acc: Account,
  referencia: string,
  concepto: string,
  cargoCents: number,
  abonoCents: number
): void {
  movements.push({
    accountId: acc.id,
    accountCode: acc.code,
    accountName: acc.name,
    referencia,
    concepto,
    cargo: fromCents(cargoCents),
    abono: fromCents(abonoCents)
  });
}

export function resolveIvaCobradoAccounts(accounts: readonly Account[]): Account[] {
  const matched = accounts.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '208.02' || a.code.startsWith('208-02')) return false;
    return (
      sat === '208.01' || sat.startsWith('208.01') || a.code.startsWith('208-01') ||
      (sat.startsWith('208') && a.name.toLowerCase().includes('iva'))
    );
  });
  return matched.length > 0 ? matched : [resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO')];
}

export function resolveIvaPagadoAccounts(accounts: readonly Account[]): Account[] {
  const matched = accounts.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '118.03' || a.code.startsWith('118-03')) return false;
    return (
      sat === '118.01' || sat === '118.02' || sat.startsWith('118.01') || sat.startsWith('118.02') ||
      a.code.startsWith('118-01') || a.code.startsWith('118-02') ||
      (sat.startsWith('118') && a.name.toLowerCase().includes('iva'))
    );
  });
  return matched.length > 0 ? matched : [resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_PAGADO')];
}

export function push208Subaccounts(
  movements: AutoPolizaMovementDraft[],
  cobradoAccounts: readonly (Account | AccountWithBalance)[],
  fallbackAcc: Account,
  ivaCobradoCents: number,
  referencia: string
): void {
  if (ivaCobradoCents <= 0) return;
  const label = 'Cancelación mensual de IVA Trasladado Cobrado';
  const slots = cobradoAccounts
    .map((a) => {
      const bal = a as Account & Partial<AccountWithBalance>;
      const avail = typeof bal.finalBalance === 'number' ? Math.max(0, toCents(bal.finalBalance)) : 0;
      return { account: a, avail };
    })
    .filter((s) => s.avail > 0);
  if (slots.length === 0) {
    pushMov(movements, fallbackAcc, referencia, label, ivaCobradoCents, 0);
    return;
  }
  let rem = ivaCobradoCents;
  for (const s of slots) {
    if (rem <= 0) break;
    const amt = Math.min(rem, s.avail);
    if (amt <= 0) continue;
    rem -= amt;
    pushMov(movements, s.account, referencia, label, amt, 0);
  }
  if (rem > 0) pushMov(movements, fallbackAcc, referencia, label, rem, 0);
}

export function credit118Subaccounts(
  movements: AutoPolizaMovementDraft[],
  slots: Iva118SubaccountSlot[],
  fallbackAcc: Account,
  desiredCents: number,
  enforceCap: boolean,
  referencia: string,
  concepto118: string
): number {
  if (desiredCents <= 0) return 0;
  if (!enforceCap) {
    pushMov(movements, fallbackAcc, referencia, concepto118, 0, desiredCents);
    return desiredCents;
  }
  let rem = desiredCents;
  let totalCredited = 0;
  for (const slot of slots) {
    if (rem <= 0) break;
    const creditCents = Math.min(rem, slot.remainingCents);
    if (creditCents <= 0) continue;
    slot.remainingCents -= creditCents;
    rem -= creditCents;
    totalCredited += creditCents;
    pushMov(movements, slot.account, referencia, concepto118, 0, creditCents);
  }
  return totalCredited;
}

export function push118WithCap(
  movements: AutoPolizaMovementDraft[],
  accIvaPagado: Account,
  _accIvaPendiente: Account | null,
  desiredCents: number,
  remaining118Ref: { cents: number },
  referencia: string,
  concepto118: string,
  _concepto119?: string
): number {
  if (desiredCents <= 0) return 0;
  const credit118 = Math.min(desiredCents, remaining118Ref.cents);
  remaining118Ref.cents -= credit118;
  if (credit118 > 0) pushMov(movements, accIvaPagado, referencia, concepto118, 0, credit118);
  return credit118;
}

function resolveFxMonetaryAccount(accounts: readonly Account[], isNetPayable: boolean): Account {
  if (isNetPayable) {
    return (
      accounts.find((a) => a.isAffectable && a.currency === 'USD' && (a.code.startsWith('201') || a.satGroupCode?.startsWith('201'))) ??
      accounts.find((a) => a.isAffectable && (a.code.startsWith('201-02') || a.satGroupCode === '201.02')) ??
      accounts.find((a) => a.isAffectable && a.currency === 'USD' && a.type === 'PASIVO') ??
      resolveFiscalAccount(accounts, 'PROVEEDORES_NACIONALES')
    );
  }
  return (
    accounts.find((a) => a.isAffectable && a.currency === 'USD' && (a.code.startsWith('105') || a.satGroupCode?.startsWith('105'))) ??
    accounts.find((a) => a.isAffectable && (a.code.startsWith('105-02') || a.satGroupCode === '105.02')) ??
    accounts.find((a) => a.isAffectable && a.currency === 'USD' && a.type === 'ACTIVO') ??
    resolveFiscalAccount(accounts, 'CLIENTES_NACIONALES')
  );
}

const NON_MONETARY_PREFIXES = ['115', '15', '171'];

function resolveUsdMonetaryTargets(
  accounts: readonly Account[],
  diffCents: number,
  tcPromedio: number,
  tcDof: number
): Array<{ account: Account; diffCents: number }> {
  const usdMonetary = accounts
    .filter(
      (a) =>
        a.isAffectable &&
        a.currency === 'USD' &&
        (a.type === 'ACTIVO' || a.type === 'PASIVO') &&
        !NON_MONETARY_PREFIXES.some((p) => a.code.startsWith(p))
    )
    .map((a) => {
      const bal = a as Account & Partial<AccountWithBalance>;
      const rawBal = typeof bal.finalBalance === 'number' ? bal.finalBalance : a.initialBalance;
      const balCents = toCents(rawBal);
      const signedCents = (a.nature === 'ACREEDORA' ? -1 : 1) * balCents;
      return { account: a, absCents: Math.abs(balCents), signedCents };
    })
    .filter((item) => item.absCents > 0);

  if (usdMonetary.length === 0) return [];
  if (usdMonetary.length === 1) return [{ account: usdMonetary[0]!.account, diffCents }];

  const totalAbsCents = usdMonetary.reduce((s, x) => s + x.absCents, 0);
  const netSignedCents = usdMonetary.reduce((s, x) => s + x.signedCents, 0);
  const tcDelta = tcDof - tcPromedio;
  const canUseSigned =
    netSignedCents !== 0 &&
    Math.abs(netSignedCents) >= totalAbsCents * 0.25 &&
    (Math.abs(tcDelta) <= 0.0001 || (netSignedCents * tcDelta > 0) === (diffCents > 0));

  const weights = usdMonetary.map((item) => (canUseSigned ? item.signedCents : item.absCents));
  const denom = canUseSigned ? netSignedCents : totalAbsCents;

  let assigned = 0;
  return usdMonetary.map((item, idx) => {
    const isLast = idx === usdMonetary.length - 1;
    const partCents = isLast ? diffCents - assigned : Math.round((diffCents * weights[idx]!) / denom);
    assigned += partCents;
    return { account: item.account, diffCents: partCents };
  });
}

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

/**
 * Motor Contable para Revaluación Mensual de Moneda Extranjera USD (NIF B-15).
 */
export function buildExchangeFluctuationMovements(
  wp: FiscalWorkpaperResponse,
  accounts: readonly Account[]
): {
  movements: AutoPolizaMovementDraft[];
  concept: string;
} {
  const diffCents = toCents(wp.fluctuacionCambiaria.diferenciaCambiariaMxn);
  assertAccountingInvariant(
    Math.abs(diffCents) > 0,
    'ZERO_EXCHANGE_DIFF',
    'No existe diferencia cambiaria USD por registrar con el Tipo de Cambio DOF actual.'
  );

  const accUtilidad = resolveFiscalAccount(accounts, 'UTILIDAD_CAMBIARIA');
  const accPerdida = resolveFiscalAccount(accounts, 'PERDIDA_CAMBIARIA');
  const tcStr = wp.fluctuacionCambiaria.tipoCambioDofCierre.toFixed(4);
  const referencia = `TC-DOF-${tcStr}`;

  const targets = resolveUsdMonetaryTargets(
    accounts,
    diffCents,
    wp.fluctuacionCambiaria.tipoCambioPromedioRegistro,
    wp.fluctuacionCambiaria.tipoCambioDofCierre
  );

  const movements: AutoPolizaMovementDraft[] = [];
  if (targets.length > 0) {
    for (const target of targets) {
      appendFxLinePair(movements, target.account, accUtilidad, accPerdida, target.diffCents, referencia);
    }
  } else {
    const isNetPayable = toCents(wp.fluctuacionCambiaria.saldoMonedaExtranjeraUsd) < 0;
    const accMonetaria = resolveFxMonetaryAccount(accounts, isNetPayable);
    appendFxLinePair(movements, accMonetaria, accUtilidad, accPerdida, diffCents, referencia);
  }

  return {
    movements,
    concept: `Póliza de Fluctuación Cambiaria USD (T.C. DOF $${tcStr})`
  };
}

export function appendIvaNoAcreditableMovements(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly Account[],
  slots118: Iva118SubaccountSlot[],
  accIvaPagadoFallback: Account,
  enforce118Cap: boolean,
  ivaNoAcreditableCents: number,
  periodo: number
): void {
  if (ivaNoAcreditableCents <= 0) return;
  const accGastoIvaNoAcred =
    accounts.find((a) => a.isAffectable && a.code === '601-01-012') ??
    accounts.find((a) => a.isAffectable && /iva\s*no\s*acreditable/i.test(a.name)) ??
    accounts.find((a) => a.isAffectable && a.satGroupCode === '601.56') ??
    resolveFiscalAccount(accounts, 'HONORARIOS_SERVICIOS');
  const noAcredTransferred = credit118Subaccounts(
    movements,
    slots118,
    accIvaPagadoFallback,
    ivaNoAcreditableCents,
    enforce118Cap,
    `IVA-M${periodo}`,
    'Cancelación de IVA no acreditable por prorrateo Art. 5 LIVA'
  );
  if (noAcredTransferred > 0) {
    pushMov(
      movements,
      accGastoIvaNoAcred,
      `IVA-M${periodo}`,
      'IVA no acreditable por prorrateo Art. 5 LIVA (Gasto deducible Art. 28 LISR)',
      noAcredTransferred,
      0
    );
  }
}

export function pushRoundedIvaPayable(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly Account[],
  accIvaPorPagar: Account,
  rawCents: number,
  applyArt20: boolean,
  referencia: string,
  concepto: string
): void {
  if (rawCents <= 0) return;
  const payableCents = applyArt20 ? roundArt20Cff(rawCents, { isCents: true }) * 100 : rawCents;
  const roundingDiff = payableCents - rawCents;
  assertAccountingInvariant(
    Math.abs(roundingDiff) <= 50,
    'ART20_ROUNDING_EXCEEDED',
    'Ajuste por redondeo Art. 20 CFF fuera de rango ±$0.50.'
  );
  if (payableCents > 0) pushMov(movements, accIvaPorPagar, referencia, concepto, 0, payableCents);
  if (roundingDiff !== 0) {
    const accRound = resolveFiscalAccount(accounts, 'GASTO_NO_DEDUCIBLE');
    pushMov(
      movements,
      accRound,
      referencia,
      'Ajuste por redondeo fiscal Art. 20 CFF (IVA)',
      roundingDiff > 0 ? roundingDiff : 0,
      roundingDiff < 0 ? Math.abs(roundingDiff) : 0
    );
  }
}
