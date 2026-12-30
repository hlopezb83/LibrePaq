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

export function buildEstadoResultadosCsvRows(params: {
  reportsData: FinancialStatementsResponse;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  period: number;
  hideZeroAccounts?: boolean;
  formatVerticalPct?: (amount: number, base: number) => string;
}): Array<Array<string | number>> {
  const {
    reportsData,
    prevMonthIncomeStatement,
    period,
    hideZeroAccounts = false,
    formatVerticalPct = formatDeliverableVerticalPct
  } = params;
  const er = reportsData.incomeStatement;
  const p = er.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const rifNeto = er.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const safePct = (val: number) =>
    !er.totalIngresos || Math.abs(er.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, er.totalIngresos);
  const safeMesPct = (val: number) =>
    !(p?.totalIngresos) || Math.abs(p.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, p.totalIngresos);
  const momPct = (cur: number, prev: number) =>
    period === 13 ? 'N/A — Cierre' : Math.abs(prev) < 0.01 ? 'N/A' : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;

  const prevMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos, prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos, prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [], prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevMap.set(a.code, a);
    }
  }
  const filterEr = (list: AccountWithBalance[], expected: 'DEUDORA' | 'ACREEDORA') =>
    hideZeroAccounts
      ? list.filter((a) => {
          const prevAcc = prevMap.get(a.code);
          return Math.abs(a.finalBalance) >= 0.01 || Math.abs(signedMes(a, expected)) >= 0.01 || Math.abs(prevAcc ? signedMes(prevAcc, expected) : 0) >= 0.01;
        })
      : list;
  const mapEr = (rubro: string, a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') => {
    const mes = signedMes(a, expected);
    const prevMes = prevMap.get(a.code) ? signedMes(prevMap.get(a.code)!, expected) : 0;
    const ytd = signedBal(a, expected);
    return [rubro, a.code, a.name, mes, safeMesPct(mes), prevMes, momPct(mes, prevMes), ytd, safePct(ytd)];
  };
  const subRow = (rubro: string, label: string, m: number, pmVal: number, y: number) =>
    [rubro, '', label, m, safeMesPct(m), pmVal, momPct(m, pmVal), y, safePct(y)];

  return [
    ...filterEr(er.ingresos, 'ACREEDORA').map((a) => mapEr('INGRESOS', a, 'ACREEDORA')),
    subRow('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
    ...filterEr(er.costos, 'DEUDORA').map((a) => mapEr('COSTOS', a, 'DEUDORA')),
    subRow('TOTAL COSTOS', 'Costo de Ventas', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
    subRow('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
    ...filterEr(er.gastos, 'DEUDORA').map((a) => mapEr('GASTOS', a, 'DEUDORA')),
    subRow('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
    subRow('UTILIDAD OPERACION', 'Utilidad de Operación (NIF B-3)', p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
    ...filterEr(er.rifProductos ?? [], 'ACREEDORA').map((a) => mapEr('RIF PRODUCTOS', a, 'ACREEDORA')),
    ...filterEr(er.rifGastos ?? [], 'DEUDORA').map((a) => mapEr('RIF GASTOS', a, 'DEUDORA')),
    subRow('RIF NETO', 'Resultado Integral de Financiamiento', p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
    subRow('UAI', 'Utilidad antes de Impuestos', p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
    ...filterEr(er.isrEjercicio ?? [], 'DEUDORA').map((a) => mapEr('ISR EJERCICIO', a, 'DEUDORA')),
    ...(totalIsr !== 0 || (er.isrEjercicio && er.isrEjercicio.length > 0)
      ? [subRow('PROVISION ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
      : []),
    subRow('UTILIDAD NETA', 'Utilidad Neta del Ejercicio (NIF B-3)', p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, er.utilidadNeta)
  ];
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
