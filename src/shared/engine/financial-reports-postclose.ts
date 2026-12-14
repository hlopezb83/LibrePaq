import type { AccountWithBalance } from '../types';
import { backOutClosingMovementsFromAccounts, getRegisteredClosingMovements, isClosingTargetCapitalAccount, type ClosingMovementCents } from './financial-reports-rollup';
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

  const pnl = accounts.filter(
    (a) =>
      (a.type === 'INGRESOS' || a.type === 'COSTOS' || a.type === 'GASTOS') &&
      (a.isAffectable || a.level >= 2)
  );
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
    if (a.type === 'INGRESOS' || a.type === 'COSTOS' || a.type === 'GASTOS') {
      const initCents = toCents(a.initialBalanceComputed);
      const chgCents = toCents(a.periodCharges);
      const credCents = toCents(a.periodCredits);
      if (a.nature === 'ACREEDORA') {
        const normalSign = initCents >= 0;
        const preCloseCents = normalSign ? initCents + credCents : initCents;
        return {
          ...a,
          periodCharges: normalSign ? 0 : fromCents(chgCents),
          periodCredits: normalSign ? fromCents(credCents) : 0,
          finalBalance: fromCents(preCloseCents)
        };
      }
      const normalSign = initCents >= 0;
      const preCloseCents = normalSign ? initCents + chgCents : initCents;
      return {
        ...a,
        periodCharges: normalSign ? fromCents(chgCents) : 0,
        periodCredits: normalSign ? 0 : fromCents(credCents),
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
  const pnlParents = [...byCode.values()]
    .filter(
      (a) =>
        (a.type === 'INGRESOS' || a.type === 'COSTOS' || a.type === 'GASTOS') &&
        !leafIds.has(a.id)
    )
    .sort((a, b) => b.level - a.level);

  for (const parent of pnlParents) {
    const children = [...byCode.values()].filter((c) => c.parentCode === parent.code);
    if (children.length === 0) continue;
    let initC = 0;
    let chgC = 0;
    let credC = 0;
    let finC = 0;
    for (const child of children) {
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
    byCode.set(parent.code, parent);
  }

  return {
    isPreCloseP13: true,
    accounts: adjusted.map((a) => byCode.get(a.code) ?? a)
  };
}
