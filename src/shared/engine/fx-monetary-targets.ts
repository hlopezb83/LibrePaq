import type { Account, AccountWithBalance } from '../types';
import { toCents } from './invariants-and-math';
import { resolveFiscalAccount } from './auto-poliza.engine';

export interface ExchangeFluctuationMovementInput {
  accountId: string;
  cargo?: number;
  abono?: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
}

export interface BuildExchangeFluctuationOptions {
  movements?: ReadonlyArray<ExchangeFluctuationMovementInput>;
  meBalancesByAccountId?: ReadonlyMap<string, number> | Record<string, number>;
}

export function resolveFxMonetaryAccount(accounts: readonly Account[], isNetPayable: boolean): Account {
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
    accounts.find((a) => a.isAffectable && a.currency === 'USD' && a.type === 'ACTIVO' && !a.code.startsWith('102')) ??
    accounts.find((a) => a.isAffectable && a.currency === 'USD' && a.type === 'ACTIVO') ??
    resolveFiscalAccount(accounts, 'CLIENTES_NACIONALES')
  );
}

const NON_MONETARY_PREFIXES = ['115', '15', '171'];

type UsdAccountWithMe = Account & Partial<AccountWithBalance> & { saldoMe?: number | null; finalBalanceMe?: number | null };

function resolveAccountSignedMeCents(acc: UsdAccountWithMe, options?: BuildExchangeFluctuationOptions): number | null {
  const mapVal = options?.meBalancesByAccountId instanceof Map
    ? options.meBalancesByAccountId.get(acc.id)
    : options?.meBalancesByAccountId ? (options.meBalancesByAccountId as Record<string, number>)[acc.id] : undefined;
  const direct = typeof mapVal === 'number' ? mapVal : typeof acc.finalBalanceMe === 'number' ? acc.finalBalanceMe : acc.saldoMe;
  if (typeof direct === 'number' && Number.isFinite(direct)) return (acc.nature === 'ACREEDORA' ? -1 : 1) * toCents(direct);
  if (options?.movements) {
    let hasMe = false;
    let netSigned = 0;
    for (const m of options.movements) {
      if (m.accountId === acc.id && (m.cargoMe != null || m.abonoMe != null)) {
        hasMe = true;
        netSigned += toCents(Number(m.cargoMe ?? 0)) - toCents(Number(m.abonoMe ?? 0));
      }
    }
    if (hasMe) return netSigned;
  }
  return null;
}

function allocateBySignedWeights(
  items: ReadonlyArray<{ account: Account; signedCents: number }>,
  diffCents: number
): Array<{ account: Account; diffCents: number }> {
  const denom = items.reduce((s, x) => s + x.signedCents, 0);
  if (denom === 0) return [];
  let assigned = 0;
  return items.map((item, idx) => {
    const partCents = idx === items.length - 1 ? diffCents - assigned : Math.round((diffCents * item.signedCents) / denom);
    assigned += partCents;
    return { account: item.account, diffCents: partCents };
  });
}

export function resolveUsdMonetaryTargets(
  accounts: readonly Account[],
  diffCents: number,
  tcPromedio: number,
  tcDof: number,
  options?: BuildExchangeFluctuationOptions
): { targets: Array<{ account: Account; diffCents: number }>; usedExactMe: boolean } {
  const usdMonetaryAll = (accounts as UsdAccountWithMe[]).filter(
    (a) => a.isAffectable && a.currency === 'USD' && (a.type === 'ACTIVO' || a.type === 'PASIVO') && !NON_MONETARY_PREFIXES.some((p) => a.code.startsWith(p))
  );
  const exactTargets: Array<{ account: Account; diffCents: number }> = [];
  const exactAccountIds = new Set<string>();
  let hasAnyMe = false;
  let exactNonBankDiffSumCents = 0;
  for (const a of usdMonetaryAll) {
    const signedMeCents = resolveAccountSignedMeCents(a, options);
    if (signedMeCents === null) continue;
    hasAnyMe = true;
    exactAccountIds.add(a.id);
    const rawBal = typeof a.finalBalance === 'number' ? a.finalBalance : a.initialBalance;
    const signedBookMxnCents = (a.nature === 'ACREEDORA' ? -1 : 1) * toCents(rawBal);
    const accDiff = Math.round(signedMeCents * tcDof) - signedBookMxnCents;
    const isBank102 = a.code.startsWith('102') || Boolean(a.satGroupCode?.startsWith('102'));
    if (accDiff !== 0) {
      exactTargets.push({ account: a, diffCents: accDiff });
      if (!isBank102) exactNonBankDiffSumCents += accDiff;
    }
  }
  const remainingDiffCents = diffCents - exactNonBankDiffSumCents;
  if (hasAnyMe) {
    const remainingNonMe = usdMonetaryAll
      .filter((a) => !exactAccountIds.has(a.id) && !a.code.startsWith('102') && !a.satGroupCode?.startsWith('102'))
      .map((a) => {
        const rawBal = typeof a.finalBalance === 'number' ? a.finalBalance : a.initialBalance;
        const balCents = toCents(rawBal);
        return { account: a, absCents: Math.abs(balCents), signedCents: (a.nature === 'ACREEDORA' ? -1 : 1) * balCents };
      })
      .filter((item) => item.absCents > 0);
    if (remainingNonMe.length > 0 && Math.abs(remainingDiffCents) >= 1) {
      return { targets: [...exactTargets, ...allocateBySignedWeights(remainingNonMe, remainingDiffCents)], usedExactMe: true };
    }
    return { targets: exactTargets, usedExactMe: true };
  }

  // Fallback sin movimientos ME: nunca prorratear CFDIs PPD sobre cuentas bancarias 102 USD ni invertir signos de pasivo.
  const prorationPool = usdMonetaryAll
    .filter((a) => !a.code.startsWith('102') && !a.satGroupCode?.startsWith('102'))
    .map((a) => {
      const rawBal = typeof a.finalBalance === 'number' ? a.finalBalance : a.initialBalance;
      const balCents = toCents(rawBal);
      return { account: a, absCents: Math.abs(balCents), signedCents: (a.nature === 'ACREEDORA' ? -1 : 1) * balCents };
    })
    .filter((item) => item.absCents > 0);

  if (prorationPool.length === 0) return { targets: [], usedExactMe: false };
  if (prorationPool.length === 1) return { targets: [{ account: prorationPool[0]!.account, diffCents }], usedExactMe: false };

  const totalAbsCents = prorationPool.reduce((s, x) => s + x.absCents, 0);
  const netSignedCents = prorationPool.reduce((s, x) => s + x.signedCents, 0);
  const tcDelta = tcDof - tcPromedio;
  const canUseSigned =
    netSignedCents !== 0 &&
    Math.abs(netSignedCents) >= totalAbsCents * 0.25 &&
    (Math.abs(tcDelta) <= 0.0001 || (netSignedCents * tcDelta > 0) === (diffCents > 0));

  if (canUseSigned) return { targets: allocateBySignedWeights(prorationPool, diffCents), usedExactMe: false };

  const sameSign = Math.abs(tcDelta) > 0.0001
    ? prorationPool.filter((x) => (x.signedCents * tcDelta > 0) === (diffCents > 0))
    : prorationPool.filter((x) => (x.signedCents < 0) === (diffCents < 0));
  return { targets: sameSign.length > 0 ? allocateBySignedWeights(sameSign, diffCents) : [], usedExactMe: false };
}
