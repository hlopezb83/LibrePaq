import type { AccountWithBalance, FinancialStatementsResponse } from '../types';
import { sumGroupBySatPrefix } from './dashboard.engine';
import { getLeafIds } from './financial-reports-helpers';
import { fromCents } from './invariants-and-math';

export function sumSatPrefixesFromTrialBalance(
  trialBalance: readonly AccountWithBalance[],
  prefixes: readonly string[],
  expectedNature: 'DEUDORA' | 'ACREEDORA' = 'DEUDORA'
): number {
  const baseLeaves = getLeafIds(trialBalance);
  const leafIds = new Set(
    trialBalance.filter((a) => a.isAffectable && baseLeaves.has(a.id)).map((a) => a.id)
  );
  const totalCents = prefixes.reduce(
    (sum, prefix) => sum + sumGroupBySatPrefix(trialBalance, leafIds, prefix, expectedNature),
    0
  );
  return fromCents(totalCents);
}

export const sumCashAndBanks101To103 = (trialBalance: readonly AccountWithBalance[]): number =>
  sumSatPrefixesFromTrialBalance(trialBalance, ['101', '102', '103'], 'DEUDORA');

export const formatDeliverableVerticalPct = (amount: number, base: number): string =>
  !base || Math.abs(base) < 0.01 ? '0.0%' : `${((amount / base) * 100).toFixed(1)}%`;

export const isNonZeroAccountRow = (a: AccountWithBalance): boolean =>
  Math.abs(a.initialBalanceComputed) >= 0.01 ||
  Math.abs(a.periodCharges) >= 0.01 ||
  Math.abs(a.periodCredits) >= 0.01 ||
  Math.abs(a.finalBalance) >= 0.01;

export const signedBal = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA'): number =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

export const signedMes = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA'): number =>
  expected === 'ACREEDORA'
    ? a.periodCredits - a.periodCharges
    : a.periodCharges - a.periodCredits;

export function buildBalanzaCsvRows(
  trialBalance: readonly AccountWithBalance[],
  hideZeroAccounts = false
): Array<Array<string | number>> {
  const rows = hideZeroAccounts ? trialBalance.filter(isNonZeroAccountRow) : trialBalance;
  return rows.map((r) => [
    r.code, r.name, r.satGroupCode, r.nature, r.level,
    r.initialBalanceComputed, r.periodCharges, r.periodCredits, r.finalBalance
  ]);
}

export function buildPrevAccMap(
  prevEr: FinancialStatementsResponse['incomeStatement'] | null
): Map<string, AccountWithBalance> {
  const map = new Map<string, AccountWithBalance>();
  if (!prevEr) return map;
  const groups = [
    prevEr.ingresos,
    prevEr.costos,
    prevEr.gastos,
    prevEr.rifProductos ?? [],
    prevEr.rifGastos ?? [],
    prevEr.isrEjercicio ?? []
  ];
  for (const grp of groups) {
    for (const a of grp) map.set(a.code, a);
  }
  return map;
}

type IncomeColumns = [string, string, string, number, string, number, string, number, string];

interface IncomeOptions {
  reportsData: FinancialStatementsResponse;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  period: number;
  hideZeroAccounts?: boolean;
  formatVerticalPct?: (amount: number, base: number) => string;
}

export function incomeRows({
  reportsData: { incomeStatement: er }, prevMonthIncomeStatement, period, hideZeroAccounts = false,
  formatVerticalPct = formatDeliverableVerticalPct
}: IncomeOptions, layout: 'dossier' | 'excel' | 'report') {
  const p = er.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const prevMap = buildPrevAccMap(prevMonthIncomeStatement ?? null);
  const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const rifNeto = er.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const pct = (val: number, base?: number) =>
    !base || Math.abs(base) < 0.01 ? '0.0%' : formatVerticalPct(val, base);
  const variation = (cur: number, prev: number) =>
    period === 13 ? 'N/A — Cierre' : Math.abs(prev) < 0.01 ? 'N/A' : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;

  function row(label: string, name: string, month: number, prior: number, year: number, account?: AccountWithBalance) {
    const cells: IncomeColumns = [
      label, account ? account.code : '', name, month, pct(month, p?.totalIngresos),
      prior, variation(month, prior), year, pct(year, er.totalIngresos)
    ];
    return { cells, subtotal: !account };
  }
  const detail = (label: string, accounts: AccountWithBalance[], expected: 'DEUDORA' | 'ACREEDORA') =>
    accounts.flatMap(a => {
      const prev = prevMap.get(a.code);
      const month = signedMes(a, expected);
      const prior = prev ? signedMes(prev, expected) : 0;
      const active = Math.abs(a.finalBalance) >= 0.01 || Math.abs(month) >= 0.01 || Math.abs(prior) >= 0.01;
      return hideZeroAccounts && !active ? [] : [row(label, a.name, month, prior, signedBal(a, expected), a)];
    });

  // El informe, el expediente y Excel conservan sus rótulos históricos.
  const excel = layout === 'excel';
  const operation = { dossier: 'UTILIDAD OPERACION', report: 'UTILIDAD DE OPERACION', excel: 'UTILIDAD DE OPERACIÓN' };
  const result = {
    dossier: 'Utilidad Neta del Ejercicio (NIF B-3)',
    report: 'Utilidad Neta del Periodo (NIF B-3)',
    excel: 'Resultado Neto Contable del Periodo (NIF B-3)'
  };
  const net = er.utilidadNeta < 0 ? 'PÉRDIDA NETA DEL EJERCICIO' : 'UTILIDAD NETA DEL EJERCICIO';
  return [
    ...detail('INGRESOS', er.ingresos, 'ACREEDORA'),
    row('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
    ...detail('COSTOS', er.costos, 'DEUDORA'),
    row('TOTAL COSTOS', excel ? 'Costo de Ventas NIF B-3' : 'Costo de Ventas', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
    row('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
    ...detail('GASTOS', er.gastos, 'DEUDORA'),
    row('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
    row(operation[layout], excel ? 'Resultado de Operación (NIF B-3)' : 'Utilidad de Operación (NIF B-3)',
      p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
    ...detail('RIF PRODUCTOS', er.rifProductos ?? [], 'ACREEDORA'),
    ...detail('RIF GASTOS', er.rifGastos ?? [], 'DEUDORA'),
    row('RIF NETO', layout === 'dossier' ? 'Resultado Integral de Financiamiento' : 'Resultado Integral de Financiamiento (702 - 701)',
      p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
    row(excel ? 'UTILIDAD ANTES DE IMPUESTOS' : 'UAI', excel ? 'Utilidad antes de Impuestos (UAI)' : 'Utilidad antes de Impuestos',
      p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
    ...detail('ISR EJERCICIO', er.isrEjercicio ?? [], 'DEUDORA'),
    ...(totalIsr !== 0 || er.isrEjercicio?.length
      ? [row(excel ? 'PROVISIÓN ISR' : 'PROVISION ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
      : []),
    row(excel ? net : 'UTILIDAD NETA', result[layout], p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, er.utilidadNeta)
  ];
}

export function buildEstadoResultadosCsvRows(params: IncomeOptions): Array<Array<string | number>> {
  return incomeRows(params, 'dossier').map(({ cells }) => cells);
}

export function buildBalanceGeneralCsvRows(
  reportsData: FinancialStatementsResponse,
  hideZeroAccounts = false
): Array<Array<string | number>> {
  const bs = reportsData.balanceSheet;
  const nif = bs.nifB6;
  const fZero = (list: AccountWithBalance[]) =>
    hideZeroAccounts ? list.filter((a) => Math.abs(a.finalBalance) >= 0.01) : list;
  const capGanadoRows = fZero(nif?.capitalGanado ?? []);
  const hasPrior305InCapGanado = capGanadoRows.some((a) => a.code.startsWith('305-'));

  return [
    ...fZero(nif?.activoCirculante ?? bs.activos).map((a) => ['ACTIVO CIRCULANTE', a.code, a.name, signedBal(a, 'DEUDORA')]),
    ...fZero(nif?.activoNoCirculante ?? []).map((a) => ['ACTIVO NO CIRCULANTE', a.code, a.name, signedBal(a, 'DEUDORA')]),
    ['TOTAL ACTIVO', '100', 'Total Activo (NIF B-6)', bs.totalActivo],
    ...fZero(nif?.pasivoCortoPlazo ?? bs.pasivos).map((a) => ['PASIVO CORTO PLAZO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ...fZero(nif?.pasivoLargoPlazo ?? []).map((a) => ['PASIVO LARGO PLAZO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ['TOTAL PASIVO', '200', 'Total Pasivo', bs.totalPasivo],
    ...fZero(nif?.capitalContribuido ?? bs.capital).map((a) => ['CAPITAL CONTRIBUIDO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ...capGanadoRows.map((a) => [
      'CAPITAL GANADO',
      a.code,
      a.code.startsWith('305-') ? `${a.name} (Pendiente traspaso de Asamblea — ejercicio anterior)` : a.name,
      signedBal(a, 'ACREEDORA')
    ]),
    [
      'UTILIDAD EJERCICIO',
      hasPrior305InCapGanado ? 'NIF B-3' : '305-01-001',
      hasPrior305InCapGanado ? 'Resultado del Ejercicio en Curso' : 'Resultado del Ejercicio Actual',
      bs.utilidadEjercicio
    ],
    ['TOTAL CAPITAL', '300', 'Total Capital Contable', bs.totalPasivoMasCapital - bs.totalPasivo],
    ['PASIVO + CAPITAL', '', 'Suma Pasivo y Capital Contable', bs.totalPasivoMasCapital]
  ];
}
