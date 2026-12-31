import type { AccountWithBalance } from '../types';
import { backOutClosingMovementsFromAccounts, getRegisteredClosingMovements, recalculateParentBalances, type ClosingMovementCents } from './closing-movements';
import { isClosingTargetCapitalAccount } from './financial-reports-rollup';
import { isPnlAccount } from './financial-reports-classification';
import { indexAccountChildren } from './ledger-descendants';
import { fromCents, toCents } from './invariants-and-math';

export function getLeafIds(accounts: readonly AccountWithBalance[]): Set<string> {
  const parentCodes = new Set(
    accounts.map((a) => a.parentCode).filter((p): p is string => Boolean(p))
  );
  const hasAffectable = accounts.some((a) => a.isAffectable);
  const leafIds = new Set<string>();
  for (const a of accounts) {
    if (parentCodes.has(a.code)) continue;
    if (!hasAffectable || a.isAffectable) {
      leafIds.add(a.id);
    }
  }
  return leafIds;
}

/**
 * Detecta cuando Periodo 13 tiene póliza CIERRE_ANUAL (o cuentas de resultados saldadas en $0.00)
 * y reconstruye sus saldos pre-cierre para que ER, NIF B-2/B-4 y Comparativo muestren cifras reales.
 */
export function normalizePostCloseP13Accounts(
  accounts: readonly AccountWithBalance[],
  periodo: number,
  closingMovementsByAccountId?: ReadonlyMap<string, ClosingMovementCents>
): { isPreCloseP13: boolean; accounts: AccountWithBalance[] } {
  if (periodo !== 13) return { isPreCloseP13: false, accounts: [...accounts] };

  const effectiveClosing = closingMovementsByAccountId ?? getRegisteredClosingMovements(accounts);
  if (effectiveClosing && effectiveClosing.size > 0) {
    const hasMatchingNonZero = accounts.some((a) => {
      const cm = effectiveClosing.get(a.id);
      return Boolean(cm && (cm.cargoCents !== 0 || cm.abonoCents !== 0));
    });
    if (hasMatchingNonZero) {
      return {
        isPreCloseP13: true,
        accounts: backOutClosingMovementsFromAccounts(accounts, effectiveClosing)
      };
    }
  }

  const pnl = accounts.filter(a => isPnlAccount(a) && (a.isAffectable || a.level >= 2));
  if (pnl.length === 0) return { isPreCloseP13: false, accounts: [...accounts] };

  const allClosed = pnl.every((a) => toCents(a.finalBalance) === 0);
  const hadActivity = pnl.some(
    (a) =>
      toCents(a.initialBalanceComputed) !== 0 ||
      toCents(a.periodCharges) > 0 ||
      toCents(a.periodCredits) > 0
  );
  if (!allClosed || !hadActivity) return { isPreCloseP13: false, accounts: [...accounts] };

  const leafIds = getLeafIds(accounts);
  const adjusted = accounts.map((a) => {
    if (isPnlAccount(a)) {
      const initCents = toCents(a.initialBalanceComputed);
      const chgCents = toCents(a.periodCharges);
      const credCents = toCents(a.periodCredits);
      const credit = a.nature === 'ACREEDORA';
      const normalSign = initCents >= 0;
      // Con saldo inicial negativo se conserva la columna contraria, sin sumarla al saldo.
      const keepCredits = normalSign ? credit : !credit;
      const preCloseCents = normalSign ? initCents + (credit ? credCents : chgCents) : initCents;
      return {
        ...a,
        periodCharges: keepCredits ? 0 : fromCents(chgCents),
        periodCredits: keepCredits ? fromCents(credCents) : 0,
        finalBalance: fromCents(preCloseCents)
      };
    }

    if (isClosingTargetCapitalAccount(a)) {
      return { ...a, finalBalance: a.initialBalanceComputed };
    }
    return a;
  });

  // Recalcular padres de resultados desde hojas si existen hojas afectables
  const byCode = new Map(adjusted.map((a) => [a.code, { ...a }]));
  const childrenByParent = indexAccountChildren(byCode.values());
  const pnlParents = [...byCode.values()]
    .filter(a => isPnlAccount(a) && !leafIds.has(a.id))
    .sort((a, b) => b.level - a.level);

  for (const parent of pnlParents) {
    // Sin detalle de cierre, la estimación histórica sí incorpora todas las subcuentas.
    const children = childrenByParent.get(parent.code);
    if (children) recalculateParentBalances(parent, children);
  }

  return {
    isPreCloseP13: true,
    accounts: adjusted.map((a) => byCode.get(a.code) ?? a)
  };
}
