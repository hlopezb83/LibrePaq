import type { AccountWithBalance } from '../types';

export interface LedgerDescendants {
  ids: Set<string>;
  codes: Set<string>;
}

/**
 * Prefijo de respaldo (catálogos legados sin parentCode) para una cuenta padre.
 * Paridad con account-ledger.repo.ts (SQLite): `XXX-00-000` agrega todo el rubro
 * y `XXX-YY-000` agrega sus subcuentas `XXX-YY-`.
 */
export function legacyLedgerPrefix(acc: Pick<AccountWithBalance, 'code' | 'level'>): string {
  if (acc.code.endsWith('-00-000')) {
    return acc.level === 1 ? acc.code.slice(0, 1) : `${acc.code.slice(0, 3)}-`;
  }
  if (acc.code.endsWith('-000')) return `${acc.code.slice(0, 6)}-`;
  return acc.code;
}

export function indexAccountChildren(accounts: Iterable<AccountWithBalance>) {
  const children = new Map<string, AccountWithBalance[]>();
  for (const acc of accounts) {
    if (acc.parentCode === null) continue;
    const list = children.get(acc.parentCode) ?? [];
    list.push(acc);
    children.set(acc.parentCode, list);
  }
  return children;
}

/**
 * Resuelve las cuentas afectables (ids y códigos) que alimentan el auxiliar de una cuenta:
 * la propia cuenta si es afectable, o todos sus descendientes (por parentCode y, de faltar,
 * por prefijo `-000`).
 */
export function collectLedgerDescendants(
  trialBalance: readonly AccountWithBalance[],
  targetAcc: AccountWithBalance
): LedgerDescendants {
  const ids = new Set<string>();
  const codes = new Set<string>();
  const add = (acc: AccountWithBalance): void => {
    ids.add(acc.id);
    codes.add(acc.code);
  };

  if (targetAcc.isAffectable) {
    add(targetAcc);
    return { ids, codes };
  }

  const childrenByParent = indexAccountChildren(trialBalance);

  const visited = new Set<string>();
  const queue: AccountWithBalance[] = [targetAcc];
  const maxSteps = trialBalance.length + 1;
  for (let step = 0; step < maxSteps && queue.length > 0; step += 1) {
    const curr = queue.shift();
    if (!curr || visited.has(curr.code)) continue;
    visited.add(curr.code);
    if (curr.isAffectable) add(curr);
    if (!curr.code) continue;
    for (const ch of childrenByParent.get(curr.code) ?? []) {
      if (ch.type === 'ORDEN' && curr.type !== 'ORDEN') continue;
      if (!visited.has(ch.code)) queue.push(ch);
    }
  }

  if (ids.size === 0) {
    const prefix = legacyLedgerPrefix(targetAcc);
    for (const acc of trialBalance) {
      if (acc.type === 'ORDEN' && targetAcc.type !== 'ORDEN') continue;
      if (acc.isAffectable && acc.code.startsWith(prefix)) add(acc);
    }
  }
  return { ids, codes };
}
