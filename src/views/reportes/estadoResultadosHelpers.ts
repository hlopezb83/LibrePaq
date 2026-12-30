import type { IncomeStatement12ColSummaryLine } from '../../shared/engine/income-statement-12m.engine';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../../shared/types';

export const fmtPct = (amount: number, base: number): string =>
  !base || Math.abs(base) < 0.01 ? '0.0%' : `${((amount / base) * 100).toFixed(1)}%`;

export const fmtVarPct = (
  cur: number,
  prev: number,
  period?: number,
  isWaitingPrev = false
): string => {
  if (isWaitingPrev || period === 13) return '—';
  return Math.abs(prev) < 0.01
    ? 'N/A'
    : `${cur >= prev ? '+' : ''}${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;
};

export const signedYtd = (acc: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA'): number =>
  acc.nature === expected ? acc.finalBalance : -acc.finalBalance;

export const signedMes = (acc: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA'): number =>
  expected === 'ACREEDORA'
    ? acc.periodCredits - acc.periodCharges
    : acc.periodCharges - acc.periodCredits;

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

export function incomeComparison(
  er: FinancialStatementsResponse['incomeStatement'],
  prevEr: FinancialStatementsResponse['incomeStatement'] | null
) {
  const p = er.periodTotals;
  const pm = prevEr?.periodTotals;
  const mesSales = p?.totalIngresos ?? 0;

  const utilidadOperativa = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const pUtilidadOperativa = p?.utilidadOperativa ?? (p ? p.utilidadBruta - p.totalGastos : 0);
  const pmUtilOp = pm?.utilidadOperativa ?? (pm ? pm.utilidadBruta - pm.totalGastos : 0);
  const rifProductos = er.rifProductos ?? [];
  const rifGastos = er.rifGastos ?? [];
  const rifNeto = er.rifNeto ?? 0;
  const pRifNeto = p?.rifNeto ?? 0;
  const pmRifNeto = pm?.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilidadOperativa + rifNeto;
  const pUai = p?.utilidadAntesImpuestos ?? pUtilidadOperativa + pRifNeto;
  const pmUai = pm?.utilidadAntesImpuestos ?? pmUtilOp + pmRifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const pIsr = p?.totalIsr ?? 0;
  const pmIsr = pm?.totalIsr ?? 0;
  const isLoss = er.utilidadNeta < 0;

  const prevAccMap = buildPrevAccMap(prevEr);

  return {
    p, pm, mesSales, utilidadOperativa, pUtilidadOperativa, pmUtilOp, rifProductos, rifGastos,
    rifNeto, pRifNeto, pmRifNeto, uai, pUai, pmUai, totalIsr, pIsr, pmIsr, isLoss, prevAccMap
  };
}

export function buildFallbackReportResponse(
  company: Company,
  ejercicio: number,
  periodo: number,
  incomeStatement: FinancialStatementsResponse['incomeStatement']
): FinancialStatementsResponse {
  return {
    company,
    ejercicio,
    periodo,
    trialBalance: [],
    totals: {
      initialDeudor: 0,
      initialAcreedor: 0,
      totalCargos: 0,
      totalAbonos: 0,
      finalDeudor: 0,
      finalAcreedor: 0
    },
    incomeStatement,
    balanceSheet: {
      activos: [],
      totalActivo: 0,
      pasivos: [],
      totalPasivo: 0,
      capital: [],
      totalCapitalBase: 0,
      utilidadEjercicio: incomeStatement.utilidadNeta,
      totalPasivoMasCapital: 0,
      isBalanced: true
    }
  };
}

export function hasSummary12Activity(summary: IncomeStatement12ColSummaryLine): boolean {
  return Math.abs(summary.annualTotal) >= 0.01 || summary.months.some((v) => Math.abs(v) >= 0.01);
}

export function buildEr12SegmentSlug(segmentLabel?: string | null): string {
  return segmentLabel?.trim()
    ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
    : '';
}
