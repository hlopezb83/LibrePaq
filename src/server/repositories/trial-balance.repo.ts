import { db } from '../connection';
import { toCents } from '../../shared/accounting-engine';
import { resolveAccumulatedEarningsAccount } from '../../shared/engine/financial-reports-helpers';
import { registerClosingMovementsForTrialBalance, rollUpTrialBalanceAccounts, type ClosingMovementCents } from '../../shared/engine/financial-reports-rollup';
import type { AccountWithBalance } from '../../shared/types';
import { getAccounts } from './accounts.repo';
export { computeMonthlyTrendFast } from './trial-balance-trend';

/**
 * Calcula la Balanza de Comprobación jerárquica usando aritmética en centavos enteros (H-03, H-04, H-05).
 */
export function computeTrialBalance(
  companyId: string,
  ejercicio = 2026,
  periodo = 10
): AccountWithBalance[] {
  const accounts = getAccounts(companyId);
  if (accounts.length === 0) return [];

  const hasPriorRow = db
    .query('SELECT 1 as found FROM polizas WHERE company_id = ? AND ejercicio < ? LIMIT 1')
    .get(companyId, ejercicio) as { found: number } | null;
  const hasPriorYearMovements = Boolean(hasPriorRow);

  const priorRows = db
    .query<{
    account_id: string;
    sum_cargo: number;
    sum_abono: number;
  }, [string, number, number, number, string]>(`
      SELECT m.account_id, COALESCE(SUM(m.cargo), 0) as sum_cargo, COALESCE(SUM(m.abono), 0) as sum_abono
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND (
        (p.ejercicio = ? AND p.periodo < ?)
        OR (p.ejercicio < ? AND m.account_id IN (
          SELECT id FROM accounts WHERE company_id = ? AND type IN ('ACTIVO', 'PASIVO', 'CAPITAL', 'ORDEN')
        ))
      )
      GROUP BY m.account_id
    `)
    .all(companyId, ejercicio, periodo, ejercicio, companyId);

  const priorChargesCentsMap = new Map<string, number>();
  const priorCreditsCentsMap = new Map<string, number>();
  let priorRolloverCargoCents = 0;
  let priorRolloverAbonoCents = 0;

  for (const r of priorRows) {
    priorChargesCentsMap.set(r.account_id, toCents(r.sum_cargo));
    priorCreditsCentsMap.set(r.account_id, toCents(r.sum_abono));
  }

  if (hasPriorYearMovements) {
    for (const acc of accounts) {
      if (!acc.isAffectable) continue;
      if (acc.type !== 'INGRESOS' && acc.type !== 'COSTOS' && acc.type !== 'GASTOS') {
        continue;
      }
      const initCents = toCents(acc.initialBalance);
      if (initCents === 0) continue;
      if (acc.nature === 'ACREEDORA') priorRolloverAbonoCents += initCents;
      else priorRolloverCargoCents += initCents;
    }
  }

  // AUD-R6-01: Acumular resultados de ejercicios previos sin póliza de cierre en Capital (301-02-001 / 304.01)
  const unclosedPrior = db
    .query(`
      SELECT COALESCE(SUM(m.cargo), 0) as sum_cargo, COALESCE(SUM(m.abono), 0) as sum_abono
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND p.ejercicio < ? AND m.account_id IN (
        SELECT id FROM accounts WHERE company_id = ? AND type IN ('INGRESOS', 'COSTOS', 'GASTOS')
      )
    `)
    .get(companyId, ejercicio, companyId) as { sum_cargo: number; sum_abono: number } | null;

  if (unclosedPrior) {
    priorRolloverCargoCents += toCents(unclosedPrior.sum_cargo);
    priorRolloverAbonoCents += toCents(unclosedPrior.sum_abono);
  }

  if (priorRolloverCargoCents !== 0 || priorRolloverAbonoCents !== 0) {
    try {
      const accumAcc = resolveAccumulatedEarningsAccount(accounts);
      priorChargesCentsMap.set(accumAcc.id, (priorChargesCentsMap.get(accumAcc.id) || 0) + priorRolloverCargoCents);
      priorCreditsCentsMap.set(accumAcc.id, (priorCreditsCentsMap.get(accumAcc.id) || 0) + priorRolloverAbonoCents);
    } catch {
      // Ignorar si el catálogo carece de cuenta de resultados acumulados
    }
  }

  const currentRows = db
    .query<{
    account_id: string;
    sum_cargo: number;
    sum_abono: number;
  }, [string, number, number]>(`
      SELECT m.account_id, COALESCE(SUM(m.cargo), 0) as sum_cargo, COALESCE(SUM(m.abono), 0) as sum_abono
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo = ?
      GROUP BY m.account_id
    `)
    .all(companyId, ejercicio, periodo);

  const chargesCentsByAccountId = new Map<string, number>();
  const creditsCentsByAccountId = new Map<string, number>();
  for (const r of currentRows) {
    chargesCentsByAccountId.set(r.account_id, toCents(r.sum_cargo));
    creditsCentsByAccountId.set(r.account_id, toCents(r.sum_abono));
  }

  const rolled = rollUpTrialBalanceAccounts(
    accounts,
    priorChargesCentsMap,
    priorCreditsCentsMap,
    chargesCentsByAccountId,
    creditsCentsByAccountId,
    { zeroResultInitialBalances: hasPriorYearMovements }
  );

  if (periodo === 13) {
    const cierreRows = db
      .query<{
      account_id: string;
      sum_cargo: number;
      sum_abono: number;
    }, [string, number]>(`
        SELECT m.account_id, COALESCE(SUM(m.cargo), 0) as sum_cargo, COALESCE(SUM(m.abono), 0) as sum_abono
        FROM poliza_movements m
        INNER JOIN polizas p ON m.poliza_id = p.id
        WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo = 13 AND p.origin = 'CIERRE_ANUAL'
        GROUP BY m.account_id
      `)
      .all(companyId, ejercicio);
    if (cierreRows.length > 0) {
      const closingMap = new Map<string, ClosingMovementCents>();
      for (const r of cierreRows) {
        closingMap.set(r.account_id, {
          cargoCents: toCents(r.sum_cargo),
          abonoCents: toCents(r.sum_abono)
        });
      }
      registerClosingMovementsForTrialBalance(rolled, closingMap);
    }
  }

  return rolled;
}
