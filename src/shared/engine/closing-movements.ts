import type { AccountWithBalance, ClosingMovementsRecord } from '../types';
import { indexAccountChildren } from './ledger-descendants';
import { fromCents, toCents } from './invariants-and-math';

export interface ClosingMovementCents {
  cargoCents: number;
  abonoCents: number;
}

const closingMovementsRegistry = new WeakMap<
  readonly AccountWithBalance[],
  ReadonlyMap<string, ClosingMovementCents>
>();

export function registerClosingMovementsForTrialBalance(
  trialBalance: readonly AccountWithBalance[],
  closingMap: ReadonlyMap<string, ClosingMovementCents>
): void {
  if (closingMap.size > 0) {
    closingMovementsRegistry.set(trialBalance, closingMap);
  }
}

export function getRegisteredClosingMovements(
  trialBalance: readonly AccountWithBalance[]
): ReadonlyMap<string, ClosingMovementCents> | undefined {
  return closingMovementsRegistry.get(trialBalance);
}

/** Ronda 16 (P0-24): Map -> objeto JSON (el WeakMap no sobrevive a `c.json()` ni a `fetch`). */
export function serializeClosingMovements(
  closingMap: ReadonlyMap<string, ClosingMovementCents> | undefined
): ClosingMovementsRecord | undefined {
  if (!closingMap || closingMap.size === 0) return undefined;
  const out: ClosingMovementsRecord = {};
  for (const [accountId, cm] of closingMap) {
    out[accountId] = { cargoCents: cm.cargoCents, abonoCents: cm.abonoCents };
  }
  return out;
}

/** Ronda 16 (P0-24): objeto JSON -> Map consumible por `normalizePostCloseP13Accounts`. */
export function deserializeClosingMovements(
  record: ClosingMovementsRecord | ReadonlyMap<string, ClosingMovementCents> | null | undefined
): ReadonlyMap<string, ClosingMovementCents> | undefined {
  if (!record) return undefined;
  if (record instanceof Map) return record.size > 0 ? record : undefined;
  const entries = Object.entries(record as ClosingMovementsRecord);
  if (entries.length === 0) return undefined;
  return new Map(entries.map(([id, cm]) => [id, { cargoCents: cm.cargoCents, abonoCents: cm.abonoCents }]));
}

/**
 * Revierte de forma exacta los movimientos de pólizas CIERRE_ANUAL sobre cuentas afectables
 * y recalcula el roll-up jerárquico por nivel descendente, preservando pólizas de ajuste de P13.
 */
export function backOutClosingMovementsFromAccounts(
  accounts: readonly AccountWithBalance[],
  closingMap: ReadonlyMap<string, ClosingMovementCents>
): AccountWithBalance[] {
  const parentCodes = new Set(
    accounts.map((a) => a.parentCode).filter((p): p is string => Boolean(p))
  );
  const hasAffectable = accounts.some((a) => a.isAffectable);
  const isLeaf = (a: AccountWithBalance) =>
    hasAffectable ? a.isAffectable : !parentCodes.has(a.code);

  const byCode = new Map<string, AccountWithBalance>();
  for (const a of accounts) {
    if (isLeaf(a)) {
      const cm = closingMap.get(a.id);
      const chgCents = toCents(a.periodCharges) - (cm?.cargoCents ?? 0);
      const credCents = toCents(a.periodCredits) - (cm?.abonoCents ?? 0);
      const initCents = toCents(a.initialBalanceComputed);
      const finalCents =
        a.nature === 'DEUDORA' ? initCents + chgCents - credCents : initCents + credCents - chgCents;
      byCode.set(a.code, {
        ...a,
        periodCharges: fromCents(chgCents),
        periodCredits: fromCents(credCents),
        finalBalance: fromCents(finalCents)
      });
    } else {
      byCode.set(a.code, { ...a });
    }
  }

  const childrenByParent = indexAccountChildren(byCode.values());
  const parents = [...byCode.values()]
    .filter(a => a.code && !isLeaf(a))
    .sort((a, b) => b.level - a.level);

  for (const parent of parents) {
    const children = childrenByParent.get(parent.code);
    if (!children) continue;
    // Con póliza de cierre, las cuentas de orden solo suman a su propio rubro.
    recalculateParentBalances(parent, parent.type === 'ORDEN' ? children : children.filter(a => a.type !== 'ORDEN'));
  }
  return accounts.map(a => byCode.get(a.code) ?? a);
}

export function recalculateParentBalances(parent: AccountWithBalance, children: readonly AccountWithBalance[]) {
  let initial = 0;
  let charges = 0;
  let credits = 0;
  let final = 0;
  for (const child of children) {
    const sign = parent.nature === child.nature ? 1 : -1;
    initial += sign * toCents(child.initialBalanceComputed);
    charges += toCents(child.periodCharges);
    credits += toCents(child.periodCredits);
    final += sign * toCents(child.finalBalance);
  }
  parent.initialBalanceComputed = fromCents(initial);
  parent.periodCharges = fromCents(charges);
  parent.periodCredits = fromCents(credits);
  parent.finalBalance = fromCents(final);
}
