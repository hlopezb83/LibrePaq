import type { AccountWithBalance, ClosingMovementsRecord } from '../types';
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

  const childrenByParent = new Map<string, AccountWithBalance[]>();
  for (const node of byCode.values()) {
    if (!node.parentCode) continue;
    const list = childrenByParent.get(node.parentCode) ?? [];
    list.push(node);
    childrenByParent.set(node.parentCode, list);
  }

  const parentsDesc = [...byCode.values()]
    .filter((a) => !isLeaf(a) && (childrenByParent.get(a.code)?.length ?? 0) > 0)
    .sort((a, b) => b.level - a.level);

  for (const parent of parentsDesc) {
    const children = childrenByParent.get(parent.code) ?? [];
    let initC = 0;
    let chgC = 0;
    let credC = 0;
    let finC = 0;
    for (const child of children) {
      if (child.type === 'ORDEN' && parent.type !== 'ORDEN') continue;
      const sign = parent.nature === child.nature ? 1 : -1;
      initC += sign * toCents(child.initialBalanceComputed);
      chgC += toCents(child.periodCharges);
      credC += toCents(child.periodCredits);
      finC += sign * toCents(child.finalBalance);
    }
    parent.initialBalanceComputed = fromCents(initC);
    parent.periodCharges = fromCents(chgC);
    parent.periodCredits = fromCents(credC);
    parent.finalBalance = fromCents(finC);
  }

  return accounts.map((a) => byCode.get(a.code) ?? a);
}
