import type { AccountWithBalance, ClosingMovementsRecord, Company } from '../types';
import type { ComparativeAccountRow, EquityChangesRow, EquityChangesStatementData, ExtendedFinancialStatementsResponse } from '../types/extended-statements.types';
import { buildFinancialStatementsFromTrialBalance } from './financial-reports.engine';
import { computeAssetSaleResultCents } from './extended-statements-helpers';
import { normalizePostCloseP13Accounts } from './financial-reports-helpers';
import { deserializeClosingMovements } from './financial-reports-rollup';
import { fromCents, toCents } from './invariants-and-math';
import { type EquityBucket, type AccountPair, EQUITY_COLUMNS, selectLeafAccounts, computeNetIncomeFromInitialCents, buildAccountPairs, resolveEquityBucket } from './extended-statement-accounts';
import { buildCashFlowStatement } from './cash-flow-statement';

function makeEquityRow(id: string, concepto: string, rowType: EquityChangesRow['rowType'], c: Partial<Record<EquityBucket, number>>): EquityChangesRow {
  const cap = c.capitalSocial ?? 0;
  const res = c.reservaLegal ?? 0;
  const acum = c.resultadosAcumulados ?? 0;
  const ejer = c.resultadoEjercicio ?? 0;
  return {
    id, concepto, rowType,
    capitalSocial: fromCents(cap), reservaLegal: fromCents(res),
    resultadosAcumulados: fromCents(acum), resultadoEjercicio: fromCents(ejer),
    total: fromCents(cap + res + acum + ejer)
  };
}

function buildEquityChangesStatement(
  pairs: readonly AccountPair[],
  openNet: number,
  closeNet: number,
  flowNet: number,
  useComparativeOpening: boolean
): EquityChangesStatementData {
  const open: Record<EquityBucket, number> = { capitalSocial: 0, reservaLegal: 0, resultadosAcumulados: 0, resultadoEjercicio: openNet };
  const close: Record<EquityBucket, number> = { capitalSocial: 0, reservaLegal: 0, resultadosAcumulados: 0, resultadoEjercicio: closeNet };
  for (const { sample, beginCents, endCents } of pairs) {
    if (sample.type !== 'CAPITAL') continue;
    const bucket = resolveEquityBucket(sample);
    open[bucket] += beginCents;
    close[bucket] += endCents;
  }

  // Evitar fabricar dividendos negativos o doble conteo si un catálogo externo o 305 persistente retuvo openNet
  const residualPriorIn305 = close.resultadoEjercicio - closeNet;
  if (useComparativeOpening && openNet !== 0 && residualPriorIn305 === openNet) {
    close.resultadoEjercicio -= openNet;
    close.resultadosAcumulados += openNet;
  }

  const openPrior305 = open.resultadoEjercicio - openNet;
  const closePrior305 = close.resultadoEjercicio - closeNet;
  const transferred305 = openPrior305 - closePrior305;
  const singleYearCarryforward =
    !useComparativeOpening &&
    openPrior305 !== 0 &&
    (closePrior305 === 0 || (Math.abs(closePrior305) < Math.abs(openPrior305) && transferred305 * openPrior305 > 0))
      ? transferred305
      : 0;
  const carryforwardAmount = useComparativeOpening ? openNet : singleYearCarryforward;

  const rows: EquityChangesRow[] = [makeEquityRow('opening', 'Saldos Iniciales del Capital Contable', 'OPENING', open)];
  if (carryforwardAmount !== 0) {
    rows.push(makeEquityRow('carryforward', 'Traspaso de Resultado del Ejercicio Anterior a Resultados Acumulados', 'MOVEMENT', { resultadosAcumulados: carryforwardAmount, resultadoEjercicio: -carryforwardAmount }));
  }
  const capDelta = close.capitalSocial - open.capitalSocial;
  if (capDelta !== 0) rows.push(makeEquityRow('cap-social', 'Aportaciones / Movimientos de Capital Social (301)', 'MOVEMENT', { capitalSocial: capDelta }));
  const resDelta = close.reservaLegal - open.reservaLegal;
  if (resDelta !== 0) rows.push(makeEquityRow('reserva', 'Separación / Movimiento en Reserva Legal (303)', 'MOVEMENT', { resultadosAcumulados: -resDelta, reservaLegal: resDelta }));
  const accumResidual = (close.resultadosAcumulados - open.resultadosAcumulados) - carryforwardAmount + resDelta;
  if (accumResidual !== 0) rows.push(makeEquityRow('resultados-acum', 'Dividendos y Otros Movimientos en Resultados Acumulados (304)', 'MOVEMENT', { resultadosAcumulados: accumResidual }));
  const netMovement = (useComparativeOpening ? closeNet : flowNet) + (closePrior305 - (openPrior305 - singleYearCarryforward));
  if (netMovement !== 0 || rows.length === 1) rows.push(makeEquityRow('net-income', 'Resultado Integral (Utilidad / Pérdida Neta del Periodo)', 'MOVEMENT', { resultadoEjercicio: netMovement }));

  const closingRow = makeEquityRow('closing', 'Saldos Finales del Capital Contable', 'CLOSING', close);
  rows.push(closingRow);
  const openingRow = rows[0]!;
  const movementNetCents = rows.filter((r) => r.rowType === 'MOVEMENT').reduce((acc, r) => acc + toCents(r.total), 0);
  return { columns: EQUITY_COLUMNS, rows, saldoInicialTotal: openingRow.total, movimientoNetoTotal: fromCents(movementNetCents), saldoFinalTotal: closingRow.total, isBalanced: Math.abs(toCents(openingRow.total) + movementNetCents - toCents(closingRow.total)) <= 1 };
}

function buildComparativeRows(
  currentTrialBalance: readonly AccountWithBalance[],
  previousTrialBalance: readonly AccountWithBalance[] | null | undefined
): ComparativeAccountRow[] {
  const prevByCode = new Map((previousTrialBalance ?? []).map((a) => [a.code, a]));
  const seen = new Set<string>();
  const rows: ComparativeAccountRow[] = [];
  const pushRow = (curr: AccountWithBalance | undefined, prev: AccountWithBalance | undefined) => {
    const ref = curr ?? prev;
    if (!ref) return;
    const currentBalance = curr?.finalBalance ?? 0;
    const previousBalance = prev?.finalBalance ?? 0;
    const prevCents = toCents(previousBalance);
    rows.push({
      accountId: ref.id, code: ref.code, name: ref.name, type: ref.type, nature: ref.nature, level: ref.level, satGroupCode: ref.satGroupCode,
      currentBalance, previousBalance,
      varianceAmount: fromCents(toCents(currentBalance) - prevCents),
      variancePct: prevCents === 0 ? null : Number((((currentBalance - previousBalance) / Math.abs(previousBalance)) * 100).toFixed(2))
    });
  };
  for (const curr of currentTrialBalance) { seen.add(curr.code); pushRow(curr, prevByCode.get(curr.code)); }
  for (const prev of previousTrialBalance ?? []) { if (!seen.has(prev.code)) pushRow(undefined, prev); }
  return rows;
}

function hasNonZeroTrialActivity(accounts: readonly AccountWithBalance[] | null | undefined): boolean {
  if (!accounts || accounts.length === 0) return false;
  return selectLeafAccounts(accounts).some(
    (a) =>
      Math.abs(a.periodCharges) >= 0.01 ||
      Math.abs(a.periodCredits) >= 0.01 ||
      Math.abs(a.initialBalanceComputed - a.initialBalance) >= 0.01 ||
      Math.abs(a.finalBalance - a.initialBalance) >= 0.01
  );
}

/**
 * Calcula los estados financieros extendidos NIF B-2 (Flujos de Efectivo Método Indirecto),
 * NIF B-4 (Cambios en el Capital Contable) y Comparativo Interanual a partir de las balanzas.
 */
export function computeExtendedFinancialStatements(params: {
  company: Company;
  ejercicio: number;
  periodo: number;
  currentTrialBalance: readonly AccountWithBalance[];
  previousTrialBalance?: readonly AccountWithBalance[] | null;
  /** Ronda 16 (P0-24): movimientos CIERRE_ANUAL serializados de FinancialStatementsResponse (P13). */
  currentClosingMovements?: ClosingMovementsRecord | null;
  previousClosingMovements?: ClosingMovementsRecord | null;
}): ExtendedFinancialStatementsResponse {
  const { company, ejercicio, periodo, currentTrialBalance, previousTrialBalance } = params;
  const normalizedCurrTB = normalizePostCloseP13Accounts(currentTrialBalance, periodo, deserializeClosingMovements(params.currentClosingMovements)).accounts;
  const hasPrev = hasNonZeroTrialActivity(previousTrialBalance);
  const normalizedPrevTB = hasPrev
    ? normalizePostCloseP13Accounts(previousTrialBalance ?? [], 13, deserializeClosingMovements(params.previousClosingMovements)).accounts
    : null;

  const currNetCents = toCents(buildFinancialStatementsFromTrialBalance(company, normalizedCurrTB, ejercicio, periodo).incomeStatement.utilidadNeta);
  const prevNetCents = hasPrev && normalizedPrevTB
    ? toCents(buildFinancialStatementsFromTrialBalance(company, normalizedPrevTB, ejercicio - 1, 13).incomeStatement.utilidadNeta)
    : computeNetIncomeFromInitialCents(normalizedCurrTB);
  const flowNetCents = hasPrev ? currNetCents : currNetCents - prevNetCents;
  const pairs = buildAccountPairs(normalizedCurrTB, normalizedPrevTB, hasPrev);

  return {
    company, ejercicio, periodo,
    hasPreviousComparative: hasPrev,
    previousEjercicioLabel: hasPrev
      ? `Ejercicio ${ejercicio - 1}`
      : `Ejercicio ${ejercicio - 1} (Sin datos — Solo periodo actual)`,
    cashFlowWindowLabel: hasPrev
      ? `Acumulado YTD ${ejercicio} vs. Cierre ${ejercicio - 1}`
      : `Periodo ${periodo} / ${ejercicio} (Movimientos del periodo — sin ejercicio ${ejercicio - 1})`,
    cashFlow: buildCashFlowStatement(pairs, selectLeafAccounts(normalizedCurrTB), flowNetCents, hasPrev ? prevNetCents : 0, hasPrev, computeAssetSaleResultCents(selectLeafAccounts(normalizedCurrTB), hasPrev)),
    equityChanges: buildEquityChangesStatement(pairs, prevNetCents, currNetCents, flowNetCents, hasPrev),
    comparative: buildComparativeRows(normalizedCurrTB, normalizedPrevTB)
  };
}
