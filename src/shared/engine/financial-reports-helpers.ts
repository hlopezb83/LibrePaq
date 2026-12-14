import type { Account, AccountType, AccountWithBalance } from '../types';
import { resolveFiscalAccount } from './auto-poliza.engine';
import { isResultOfExerciseAccount } from './financial-reports-rollup';
import { fromCents, toCents } from './invariants-and-math';
export { getLeafIds, normalizePostCloseP13Accounts } from './financial-reports-postclose';
import { type PnlBucket, classifyPnlBucket } from './financial-reports-classification';
export { type PnlBucket, getCodePrefixNumber, isNonDeductible801Account, isIsrExpenseAccount, classifyPnlBucket } from './financial-reports-classification';

export { isResultOfExerciseAccount };

/**
 * Resuelve la cuenta de Resultados Acumulados de Ejercicios Anteriores (301-02-001 / SAT 304.01)
 * para recibir traspasos de ejercicios previos sin contaminar 305-01-001 (Resultado del Ejercicio Actual).
 */
export function resolveAccumulatedEarningsAccount(accounts: readonly Account[]): Account {
  const byExact = accounts.find((a) => a.code === '301-02-001' && a.isAffectable);
  if (byExact) return byExact;

  const bySatExact = accounts.find((a) => a.satGroupCode === '304.01' && a.isAffectable);
  if (bySatExact) return bySatExact;

  const bySatPrefix = accounts.find(
    (a) => a.satGroupCode.startsWith('304') && a.isAffectable
  );
  if (bySatPrefix) return bySatPrefix;

  const otherCap = accounts.find(
    (a) => a.type === 'CAPITAL' && a.isAffectable && !isResultOfExerciseAccount(a)
  );
  if (otherCap) return otherCap;

  return resolveFiscalAccount(accounts, 'RESULTADO_DEL_EJERCICIO');
}

export function sumRootByTypeCents(
  accounts: readonly AccountWithBalance[],
  targetType: AccountType,
  expectedNature: 'DEUDORA' | 'ACREEDORA'
): number {
  const sameTypeCodes = new Set(
    accounts.filter((a) => a.type === targetType).map((a) => a.code)
  );
  const roots = accounts.filter(
    (a) => a.type === targetType && (!a.parentCode || !sameTypeCodes.has(a.parentCode))
  );
  return roots.reduce((sum, a) => {
    const sign = a.nature === expectedNature ? 1 : -1;
    return sum + sign * toCents(a.finalBalance);
  }, 0);
}

export function isCapitalGanadoAccount(
  acc: Pick<Account, 'code' | 'satGroupCode' | 'name'>
): boolean {
  const lower = acc.name.toLowerCase();
  const sat = (acc.satGroupCode || '').trim();
  return (
    (acc.code.startsWith('301-02') && sat.startsWith('304')) ||
    sat.startsWith('304') ||
    acc.code.startsWith('303') ||
    sat.startsWith('303') ||
    acc.code.startsWith('304') ||
    acc.code.startsWith('305') ||
    sat.startsWith('305') ||
    lower.includes('resultado') ||
    lower.includes('utilidades acumuladas') ||
    lower.includes('reserva')
  );
}

export function buildScopedBucketRows(
  accounts: readonly AccountWithBalance[],
  bucket: PnlBucket,
  leafIds: ReadonlySet<string>
): AccountWithBalance[] {
  const matchingLeaves = accounts.filter(
    (a) =>
      (a.type === 'INGRESOS' || a.type === 'COSTOS' || a.type === 'GASTOS') &&
      leafIds.has(a.id) &&
      classifyPnlBucket(a) === bucket
  );
  if (matchingLeaves.length === 0) return [];

  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const hasAncestor = (leaf: AccountWithBalance, targetCode: string): boolean => {
    let currParent = leaf.parentCode;
    for (let step = 0; step < 16 && currParent; step += 1) {
      if (currParent === targetCode) return true;
      currParent = byCode.get(currParent)?.parentCode ?? null;
    }
    return false;
  };
  const hasLevel2Ancestor = (leaf: AccountWithBalance): boolean => {
    let currParent = leaf.parentCode;
    for (let step = 0; step < 16 && currParent; step += 1) {
      const pNode = byCode.get(currParent);
      if (!pNode) break;
      if (pNode.level === 2) return true;
      currParent = pNode.parentCode ?? null;
    }
    return false;
  };

  const rows: AccountWithBalance[] = [];
  for (const acc of accounts) {
    if (acc.type !== 'INGRESOS' && acc.type !== 'COSTOS' && acc.type !== 'GASTOS') continue;
    if (acc.level < 2) continue;

    if (leafIds.has(acc.id)) {
      if (classifyPnlBucket(acc) === bucket) rows.push(acc);
      continue;
    }

    if (acc.level === 2) {
      const descendants = matchingLeaves.filter(
        (l) =>
          hasAncestor(l, acc.code) ||
          (!hasLevel2Ancestor(l) && l.code.startsWith(acc.code.slice(0, 4)))
      );
      if (descendants.length === 0) continue;

      let initC = 0;
      let chgC = 0;
      let credC = 0;
      let finC = 0;
      for (const l of descendants) {
        const sign = acc.nature === l.nature ? 1 : -1;
        initC += sign * toCents(l.initialBalanceComputed);
        chgC += toCents(l.periodCharges);
        credC += toCents(l.periodCredits);
        finC += sign * toCents(l.finalBalance);
      }
      const hasAnyActivity =
        initC !== 0 || chgC !== 0 || credC !== 0 || finC !== 0 || classifyPnlBucket(acc) === bucket;
      if (!hasAnyActivity) continue;

      rows.push({
        ...acc,
        initialBalanceComputed: fromCents(initC),
        periodCharges: fromCents(chgC),
        periodCredits: fromCents(credC),
        finalBalance: fromCents(finC)
      });
    }
  }
  return rows;
}
