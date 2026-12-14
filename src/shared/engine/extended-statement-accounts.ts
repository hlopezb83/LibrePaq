import type { AccountWithBalance } from '../types';
import type { CashFlowLineItem, EquityChangesStatementData } from '../types/extended-statements.types';
import { classifyPnlBucket } from './financial-reports-helpers';
import { fromCents, toCents } from './invariants-and-math';

export type EquityBucket = 'capitalSocial' | 'reservaLegal' | 'resultadosAcumulados' | 'resultadoEjercicio';

export interface AccountPair {
  sample: AccountWithBalance;
  beginCents: number;
  endCents: number;
}

export const EQUITY_COLUMNS: EquityChangesStatementData['columns'] = [
  { key: 'capitalSocial', label: 'Capital Social', satRef: 'SAT 301' },
  { key: 'reservaLegal', label: 'Reserva Legal', satRef: 'SAT 303' },
  { key: 'resultadosAcumulados', label: 'Resultados Acumulados', satRef: 'SAT 304' },
  { key: 'resultadoEjercicio', label: 'Resultado del Ejercicio', satRef: 'SAT 305/Neto' },
  { key: 'total', label: 'Total Capital Contable', satRef: 'NIF B-4' }
];

export const getSatPrefixNum = (acc: Pick<AccountWithBalance, 'satGroupCode' | 'code'>): number => {
  const match = (acc.satGroupCode || acc.code || '').trim().match(/^(\d{3})/);
  return match?.[1] ? Number(match[1]) : 0;
};

const getSignedCents = (acc: AccountWithBalance, useInitial: boolean): number => {
  const raw = toCents(useInitial ? acc.initialBalanceComputed : acc.finalBalance);
  if (acc.type === 'ACTIVO') return acc.nature === 'DEUDORA' ? raw : -raw;
  if (acc.type === 'PASIVO' || acc.type === 'CAPITAL') return acc.nature === 'ACREEDORA' ? raw : -raw;
  return raw;
};

export const isDepreciationExpense = (acc: AccountWithBalance): boolean => {
  if (acc.type !== 'GASTOS' && acc.type !== 'COSTOS') return false;
  const lower = acc.name.toLowerCase();
  return acc.code === '601-01-006' || acc.satGroupCode.startsWith('613') || lower.includes('depreciaci') || lower.includes('amortizaci');
};

export const selectLeafAccounts = (accounts: readonly AccountWithBalance[]): AccountWithBalance[] => {
  const hasAffectable = accounts.some((a) => a.isAffectable);
  return accounts.filter((a) => (hasAffectable ? a.isAffectable : a.level >= 2));
};

export function computeNetIncomeFromInitialCents(accounts: readonly AccountWithBalance[]): number {
  const leaves = selectLeafAccounts(accounts);
  let netCents = 0;

  for (const a of leaves) {
    if (a.type !== 'INGRESOS' && a.type !== 'COSTOS' && a.type !== 'GASTOS') continue;
    const balCents = toCents(a.initialBalanceComputed);
    const bucket = classifyPnlBucket(a);
    if (bucket === 'INGRESOS' || bucket === 'RIF_PRODUCTOS') {
      netCents += (a.nature === 'ACREEDORA' ? 1 : -1) * balCents;
    } else {
      netCents -= (a.nature === 'DEUDORA' ? 1 : -1) * balCents;
    }
  }

  return netCents;
}

export function buildAccountPairs(
  currentAccounts: readonly AccountWithBalance[],
  previousAccounts: readonly AccountWithBalance[] | null | undefined,
  useComparativeOpening: boolean
): AccountPair[] {
  const currByCode = new Map(selectLeafAccounts(currentAccounts).map((a) => [a.code, a]));
  const prevByCode = new Map(selectLeafAccounts(previousAccounts ?? []).map((a) => [a.code, a]));
  const allCodes = Array.from(new Set([...currByCode.keys(), ...prevByCode.keys()])).sort();
  return allCodes.flatMap((code) => {
    const curr = currByCode.get(code);
    const prev = prevByCode.get(code);
    const sample = curr ?? prev;
    if (!sample) return [];
    const endCents = curr ? getSignedCents(curr, false) : 0;
    const beginCents = useComparativeOpening ? (prev ? getSignedCents(prev, false) : 0) : (curr ? getSignedCents(curr, true) : 0);
    return [{ sample, beginCents, endCents }];
  });
}

export function resolveEquityBucket(acc: AccountWithBalance): EquityBucket {
  if (acc.code.startsWith('301-02')) {
    return (acc.satGroupCode || '').startsWith('304') ? 'resultadosAcumulados' : 'capitalSocial';
  }
  const prefix = getSatPrefixNum(acc);
  if (prefix === 301) return 'capitalSocial';
  if (prefix === 303) return 'reservaLegal';
  if (prefix === 304) return 'resultadosAcumulados';
  if (prefix === 305 || (prefix === 302 && acc.name.toLowerCase().includes('resultado'))) return 'resultadoEjercicio';
  if (prefix === 302 || prefix === 306) return 'capitalSocial';
  return 'resultadosAcumulados';
}

export const lineIfNonZero = (code: string, label: string, cents: number, satReference: string): CashFlowLineItem[] =>
  cents !== 0 ? [{ code, label, amount: fromCents(cents), satReference }] : [];

export const isIsrPorPagarAcc = (s: Pick<AccountWithBalance, 'type' | 'code' | 'satGroupCode' | 'name'>): boolean =>
  s.type === 'PASIVO' &&
  ((s.satGroupCode || '').trim().startsWith('213.03') ||
    (s.code === '213-01-002' && !s.name.toLowerCase().includes('iva')));
