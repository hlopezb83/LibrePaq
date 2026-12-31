import type { Account, AccountWithBalance } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount } from './auto-poliza.engine';

// SQLite aporta la suma por cuenta. Demo y nube aportan cada movimiento.
// El redondeo a centavos ocurre al recibir cada dato de su origen.
export function usdMovementBalances(accounts: readonly Account[]) {
  const usd = new Map(accounts.filter(a => a.isAffectable && a.currency === 'USD').map(a => [a.id, a]));
  const totals = new Map<string, { cargo: number; abono: number }>();
  return {
    accountIds: Array.from(usd.keys()),
    add(id: string, cargo?: number | null, abono?: number | null) {
      if (!usd.has(id) || (cargo == null && abono == null)) return;
      const sum = totals.get(id) ?? { cargo: 0, abono: 0 };
      sum.cargo += toCents(Number(cargo ?? 0));
      sum.abono += toCents(Number(abono ?? 0));
      totals.set(id, sum);
    },
    balances() {
      const balances = new Map<string, number>();
      for (const [id, { cargo, abono }] of totals) {
        balances.set(id, fromCents(usd.get(id)?.nature === 'ACREEDORA' ? abono - cargo : cargo - abono));
      }
      return balances;
    }
  };
}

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
  const prefix = isNetPayable ? '201' : '105';
  const preferred = accounts.find((a) => a.isAffectable && a.currency === 'USD' &&
    (a.code.startsWith(prefix) || a.satGroupCode?.startsWith(prefix))) ??
    accounts.find((a) => a.isAffectable && (a.code.startsWith(prefix + '-02') || a.satGroupCode === prefix + '.02'));
  if (preferred) return preferred;

  if (isNetPayable) {
    return accounts.find((a) => a.isAffectable && a.currency === 'USD' && a.type === 'PASIVO') ??
      resolveFiscalAccount(accounts, 'PROVEEDORES_NACIONALES');
  }
  const usdAsset = (a: Account) => a.isAffectable && a.currency === 'USD' && a.type === 'ACTIVO';
  return accounts.find((a) => usdAsset(a) && !a.code.startsWith('102')) ??
    accounts.find(usdAsset) ?? resolveFiscalAccount(accounts, 'CLIENTES_NACIONALES');
}

const NON_MONETARY_PREFIXES = ['115', '15', '171'];

type UsdAccountWithMe = Account & Partial<AccountWithBalance> & { saldoMe?: number | null; finalBalanceMe?: number | null };

function signedCents(account: Account, balance: number) {
  return (account.nature === 'ACREEDORA' ? -1 : 1) * toCents(balance);
}

function bookCents(account: UsdAccountWithMe) {
  return signedCents(account, typeof account.finalBalance === 'number' ? account.finalBalance : account.initialBalance);
}

function isBank102(account: Account) {
  return account.code.startsWith('102') || Boolean(account.satGroupCode?.startsWith('102'));
}

function resolveAccountSignedMeCents(acc: UsdAccountWithMe, options?: BuildExchangeFluctuationOptions): number | null {
  const mapVal = options?.meBalancesByAccountId instanceof Map
    ? options.meBalancesByAccountId.get(acc.id)
    : options?.meBalancesByAccountId ? (options.meBalancesByAccountId as Record<string, number>)[acc.id] : undefined;
  const direct = typeof mapVal === 'number' ? mapVal : typeof acc.finalBalanceMe === 'number' ? acc.finalBalanceMe : acc.saldoMe;
  if (typeof direct === 'number' && Number.isFinite(direct)) return signedCents(acc, direct);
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
  const usdMonetaryAll: UsdAccountWithMe[] = accounts.filter(
    (a) => a.isAffectable && a.currency === 'USD' && (a.type === 'ACTIVO' || a.type === 'PASIVO') && !NON_MONETARY_PREFIXES.some((p) => a.code.startsWith(p))
  );
  const exactTargets: Array<{ account: Account; diffCents: number }> = [];
  const exactAccountIds = new Set<string>();
  let exactNonBankDiffSumCents = 0;
  for (const a of usdMonetaryAll) {
    const signedMeCents = resolveAccountSignedMeCents(a, options);
    if (signedMeCents === null) continue;
    exactAccountIds.add(a.id);
    const accDiff = Math.round(signedMeCents * tcDof) - bookCents(a);
    if (accDiff !== 0) {
      exactTargets.push({ account: a, diffCents: accDiff });
      if (!isBank102(a)) exactNonBankDiffSumCents += accDiff;
    }
  }

  // El prorrateo excluye saldos exactos y bancos 102 USD, incluso si no hubo movimientos en ME.
  const prorationPool = usdMonetaryAll
    .filter((a) => !exactAccountIds.has(a.id) && !isBank102(a))
    .map((account) => ({ account, signedCents: bookCents(account) }))
    .filter((item) => Math.abs(item.signedCents) > 0);

  if (exactAccountIds.size) {
    const remaining = diffCents - exactNonBankDiffSumCents;
    if (prorationPool.length && Math.abs(remaining) >= 1) {
      return { targets: [...exactTargets, ...allocateBySignedWeights(prorationPool, remaining)], usedExactMe: true };
    }
    return { targets: exactTargets, usedExactMe: true };
  }

  if (prorationPool.length === 0) return { targets: [], usedExactMe: false };
  if (prorationPool.length === 1) return { targets: [{ account: prorationPool[0]!.account, diffCents }], usedExactMe: false };

  const totalAbsCents = prorationPool.reduce((s, x) => s + Math.abs(x.signedCents), 0);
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
