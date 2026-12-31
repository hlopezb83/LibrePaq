import { toCents } from './invariants-and-math';
import { registerClosingMovementsForTrialBalance, rollUpTrialBalanceAccounts, type ClosingMovementCents } from './financial-reports-rollup';
import { resolveAccumulatedEarningsAccount } from './financial-reports-helpers';
import type { Account, AccountWithBalance, Company, FinancialStatementsResponse } from '../types';
import { scopeMovementsToSegment } from './financial-reports-segments';
import { buildFinancialStatementsFromTrialBalance } from './financial-statements-from-balance';
export { buildFinancialStatementsFromTrialBalance } from './financial-statements-from-balance';

export { rollUpTrialBalanceAccounts };

export function withOpeningBalance(account: Account): AccountWithBalance {
  return {
    ...account,
    initialBalanceComputed: account.initialBalance,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: account.initialBalance
  };
}

export interface JoinedPolizaMovementInput {
  account_id: string;
  poliza_id?: string;
  cargo: number;
  abono: number;
  business_segment_id?: string | null;
  polizas:
    | { company_id: string; ejercicio: number; periodo: number; origin?: string | null }
    | { company_id: string; ejercicio: number; periodo: number; origin?: string | null }[]
    | null;
}

/**
 * Aggregates account movements into a full hierarchical trial balance, NIF B-3 income statement,
 * and NIF B-6 balance sheet for a specific fiscal year and period.
 */
export function computeFinancialStatementsData(
  company: Company,
  catalogAccounts: AccountWithBalance[],
  movs: JoinedPolizaMovementInput[],
  ejercicio: number,
  periodo: number,
  options?: { businessSegmentId?: string | null }
): FinancialStatementsResponse {
  const segmentFilter = options?.businessSegmentId?.trim() || null;
  // Ronda 16 (P0-25): segmento activo => contrapartida técnica por póliza mixta descuadrada.
  const { accounts, movs: scopedMovs } = scopeMovementsToSegment(catalogAccounts, movs, segmentFilter);
  const isPersistentBalanceAcc = new Map(
    accounts.map((a) => [
      a.id,
      a.type === 'ACTIVO' ||
        a.type === 'PASIVO' ||
        a.type === 'ORDEN' ||
        a.type === 'CAPITAL'
    ])
  );

  const priorChargesMap = new Map<string, number>();
  const priorCreditsMap = new Map<string, number>();
  const currentChargesMap = new Map<string, number>();
  const currentCreditsMap = new Map<string, number>();
  const closingMovementsMap = new Map<string, ClosingMovementCents>();
  let priorUnclosedCargoCents = 0;
  let priorUnclosedAbonoCents = 0;
  let hasPriorYearMovements = false;

  for (const row of scopedMovs) {
    const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    if (!p) continue;
    const accId = row.account_id;
    const cargoCents = toCents(row.cargo);
    const abonoCents = toCents(row.abono);

    if (p.ejercicio < ejercicio) {
      hasPriorYearMovements = true;
      if (isPersistentBalanceAcc.get(accId)) {
        priorChargesMap.set(accId, (priorChargesMap.get(accId) || 0) + cargoCents);
        priorCreditsMap.set(accId, (priorCreditsMap.get(accId) || 0) + abonoCents);
      } else {
        priorUnclosedCargoCents += cargoCents;
        priorUnclosedAbonoCents += abonoCents;
      }
    } else if (p.ejercicio === ejercicio) {
      if (p.periodo < periodo) {
        priorChargesMap.set(accId, (priorChargesMap.get(accId) || 0) + cargoCents);
        priorCreditsMap.set(accId, (priorCreditsMap.get(accId) || 0) + abonoCents);
      } else if (p.periodo === periodo) {
        currentChargesMap.set(accId, (currentChargesMap.get(accId) || 0) + cargoCents);
        currentCreditsMap.set(accId, (currentCreditsMap.get(accId) || 0) + abonoCents);
        if (periodo === 13 && p.origin === 'CIERRE_ANUAL') {
          const prev = closingMovementsMap.get(accId) ?? { cargoCents: 0, abonoCents: 0 };
          prev.cargoCents += cargoCents;
          prev.abonoCents += abonoCents;
          closingMovementsMap.set(accId, prev);
        }
      }
    }
  }

  // Cuando zeroResultInitialBalances anula initialBalance de cuentas P&L entre ejercicios,
  // trasladar el neto de esos saldos iniciales a Utilidades Acumuladas para mantener A = P + C.
  // 305-* se mantiene como cuenta persistente de Capital hasta el Traspaso de Asamblea.
  if (hasPriorYearMovements && !segmentFilter) {
    for (const acc of accounts) {
      if (!acc.isAffectable) continue;
      if (acc.type !== 'INGRESOS' && acc.type !== 'COSTOS' && acc.type !== 'GASTOS') {
        continue;
      }
      const initCents = toCents(acc.initialBalance);
      if (initCents === 0) continue;
      if (acc.nature === 'ACREEDORA') {
        priorUnclosedAbonoCents += initCents;
      } else {
        priorUnclosedCargoCents += initCents;
      }
    }
  }

  if (priorUnclosedCargoCents !== 0 || priorUnclosedAbonoCents !== 0) {
    try {
      const accumAcc = resolveAccumulatedEarningsAccount(accounts);
      priorChargesMap.set(accumAcc.id, (priorChargesMap.get(accumAcc.id) || 0) + priorUnclosedCargoCents);
      priorCreditsMap.set(accumAcc.id, (priorCreditsMap.get(accumAcc.id) || 0) + priorUnclosedAbonoCents);
    } catch {
      // Ignore when company catalog has no equity carryforward account yet
    }
  }

  const computedAccounts = rollUpTrialBalanceAccounts(
    accounts,
    priorChargesMap,
    priorCreditsMap,
    currentChargesMap,
    currentCreditsMap,
    { zeroResultInitialBalances: hasPriorYearMovements, zeroAllInitialBalances: Boolean(segmentFilter) }
  );
  registerClosingMovementsForTrialBalance(computedAccounts, closingMovementsMap);
  const report = buildFinancialStatementsFromTrialBalance(
    company,
    computedAccounts,
    ejercicio,
    periodo,
    closingMovementsMap.size > 0 ? { closingMovementsByAccountId: closingMovementsMap } : undefined
  );
  return segmentFilter ? { ...report, businessSegmentId: segmentFilter } : report;
}
