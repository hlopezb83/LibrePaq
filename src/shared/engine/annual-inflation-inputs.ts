import type { AccountWithBalance, CustomInpcEntry } from '../types';
import { getLatestPublishedInpc, getOfficialInpc } from '../sat-inpc-catalog';
import type { AnnualMonthlyBalancesInput, AnnualTaxMonthlyBalance } from './annual-tax.engine';

export const CREDIT_PREFIXES = ['102', '103', '105', '106', '107', '113'] as const;

export const DEBT_PREFIXES = ['201', '202', '205', '213', '216', '251', '252', '253'] as const;

export function pickEvalAccounts(accounts: readonly AccountWithBalance[]): AccountWithBalance[] {
  const affectable = accounts.filter((a) => a.isAffectable);
  return affectable.length > 0 ? affectable : accounts.filter((a) => a.level >= 2);
}

export function truncate4(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor((value + 1e-12) * 10000) / 10000;
}

export function resolveAnnualInpcPair(
  ejercicio: number,
  inpcAnterior?: number,
  inpcActual?: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): { inpcCierreAnterior: number; inpcCierreActual: number } {
  const fallbackAnt =
    getOfficialInpc(ejercicio - 1, 12, customInpcEntries) ??
    getLatestPublishedInpc(customInpcEntries) ??
    137.949;
  const fallbackAct =
    getOfficialInpc(ejercicio, 12, customInpcEntries) ??
    getLatestPublishedInpc(customInpcEntries) ??
    143.042;
  return {
    inpcCierreAnterior: inpcAnterior !== undefined && Number(inpcAnterior) > 0 ? Number(inpcAnterior) : fallbackAnt,
    inpcCierreActual: inpcActual !== undefined && Number(inpcActual) > 0 ? Number(inpcActual) : fallbackAct
  };
}

export function hasPrefix(acc: AccountWithBalance, prefixes: readonly string[]): boolean {
  const code = acc.code ?? '';
  const sat = acc.satGroupCode ?? '';
  return prefixes.some((p) => code.startsWith(p) || sat.startsWith(p));
}

export function isExcludedInflationCredit(acc: AccountWithBalance): boolean {
  const code = acc.code ?? '';
  const sat = acc.satGroupCode ?? '';
  if (code === '107-01-001' || sat === '107.01') return true;
  if (code.startsWith('107-02') || sat === '107.02' || sat.startsWith('107.02')) return true;
  if (
    code === '113-01-002' ||
    code === '113-01-003' ||
    code.startsWith('113-02') ||
    code.startsWith('113-03') ||
    sat === '113.02' ||
    sat.startsWith('113.02') ||
    sat === '113.03' ||
    sat.startsWith('113.03')
  ) {
    return true;
  }
  const lower = acc.name.toLowerCase();
  return (
    code.startsWith('107') &&
    (lower.includes('empleado') ||
      lower.includes('funcionario') ||
      lower.includes('socio') ||
      lower.includes('accionista'))
  );
}

export function isExcludedInflationDebt(acc: AccountWithBalance): boolean {
  const code = acc.code ?? '';
  const sat = acc.satGroupCode ?? '';
  const lower = acc.name.toLowerCase();
  if (sat === '213.03' || sat.startsWith('213.03') || code === '213-01-002') return true;
  if (sat === '216.11' || sat.startsWith('216.11') || code.startsWith('216-11')) return true;
  if (code.startsWith('210') || code.startsWith('211') || sat.startsWith('210') || sat.startsWith('211')) return true;
  return code.startsWith('213') && lower.includes('isr');
}

export function normalizeMonthlyBalances(
  input: AnnualMonthlyBalancesInput,
  fallbackTrialBalance: readonly AccountWithBalance[]
): AnnualTaxMonthlyBalance[] {
  const map = new Map<number, readonly AccountWithBalance[]>();
  if (input instanceof Map) {
    for (const [p, accs] of input.entries()) if (p >= 1 && p <= 12) map.set(p, accs);
  } else if (Array.isArray(input)) {
    for (const item of input) if (item && item.periodo >= 1 && item.periodo <= 12) map.set(item.periodo, item.accounts);
  } else if (input && typeof input === 'object') {
    for (const [k, accs] of Object.entries(input)) {
      const p = Number(k);
      if (p >= 1 && p <= 12 && Array.isArray(accs)) map.set(p, accs);
    }
  }
  if (map.size === 0) {
    return Array.from({ length: 12 }, (_, idx) => ({ periodo: idx + 1, accounts: fallbackTrialBalance }));
  }
  return Array.from(map.entries()).sort((a, b) => a[0] - b[0]).map(([periodo, accounts]) => ({ periodo, accounts }));
}
