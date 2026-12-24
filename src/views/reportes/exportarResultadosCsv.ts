import { downloadCsvFile } from '../../lib/formatters';
import type { AccountWithBalance, FinancialStatementsResponse } from '../../shared/types';

export const signedYtd = (a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

const signedMes = (a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  expected === 'ACREEDORA' ? a.periodCredits - a.periodCharges : a.periodCharges - a.periodCredits;

export function exportarResultadosCsv(
  data: FinancialStatementsResponse, periodCode: string,
  prevMonthIncomeStatement?: FinancialStatementsResponse["incomeStatement"] | null,
  segmentLabel?: string | null
) {
  if (data.simulation) throw Error('Usa el CSV del laboratorio para una simulación.');
  const er = data.incomeStatement;
  const p = er.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const activeSegment = segmentLabel?.trim() || 'Consolidado';
  const base = er.totalIngresos || 0;
  const baseMes = p?.totalIngresos || 0;
  const pct = (val: number) => (Math.abs(base) >= 0.01 ? `${((val / base) * 100).toFixed(1)}%` : '0.0%');
  const pctMes = (val: number) => (Math.abs(baseMes) >= 0.01 ? `${((val / baseMes) * 100).toFixed(1)}%` : '0.0%');
  const momPct = (cur: number, prev: number) =>
    data.periodo === 13
      ? 'N/A — Cierre'
      : Math.abs(prev) < 0.01
        ? 'N/A'
        : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;
  const totalIsr = er.totalIsr ?? 0;
  const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const rifNeto = er.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;

  const prevMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos,
      prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos,
      prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [],
      prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevMap.set(a.code, a);
    }
  }

  const mapRow = (rubro: string, a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') => {
    const mes = signedMes(a, expected);
    const prevAcc = prevMap.get(a.code);
    const prevMes = prevAcc ? signedMes(prevAcc, expected) : 0;
    const ytd = signedYtd(a, expected);
    return [rubro, activeSegment, a.code, a.name, mes, pctMes(mes), prevMes, momPct(mes, prevMes), ytd, pct(ytd)];
  };

  const subRow = (rubro: string, desc: string, mesVal: number, prevMesVal: number, ytdVal: number): Array<string | number> => [
    rubro, activeSegment, '', desc, mesVal, pctMes(mesVal), prevMesVal, momPct(mesVal, prevMesVal), ytdVal, pct(ytdVal)
  ];

  const rows: Array<Array<string | number>> = [
    ...er.ingresos.map((a) => mapRow('INGRESOS', a, 'ACREEDORA')),
    subRow('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
    ...er.costos.map((a) => mapRow('COSTOS', a, 'DEUDORA')),
    subRow('TOTAL COSTOS', 'Costo de Ventas', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
    subRow('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
    ...er.gastos.map((a) => mapRow('GASTOS', a, 'DEUDORA')),
    subRow('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
    subRow('UTILIDAD DE OPERACION', 'Utilidad de Operación (NIF B-3)', p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
    ...(er.rifProductos ?? []).map((a) => mapRow('RIF PRODUCTOS', a, 'ACREEDORA')),
    ...(er.rifGastos ?? []).map((a) => mapRow('RIF GASTOS', a, 'DEUDORA')),
    subRow('RIF NETO', 'Resultado Integral de Financiamiento (702 - 701)', p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
    subRow('UAI', 'Utilidad antes de Impuestos', p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
    ...(er.isrEjercicio ?? []).map((a) => mapRow('ISR EJERCICIO', a, 'DEUDORA')),
    ...(totalIsr !== 0 || (er.isrEjercicio && er.isrEjercicio.length > 0)
      ? [subRow('PROVISION ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
      : []),
    subRow('UTILIDAD NETA', 'Utilidad Neta del Periodo (NIF B-3)', p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, er.utilidadNeta)
  ];

  const segSlug = segmentLabel?.trim()
    ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
    : '';
  downloadCsvFile(
    `Estado_Resultados_${data.company.rfc}_${data.ejercicio}_${periodCode}${segSlug}.csv`,
    ['Rubro Contable', 'Segmento', 'Código', 'Nombre Cuenta', 'Del Mes MXN', '% Mes', 'Mes Ant. MXN', 'Var. MoM %', 'Acumulado YTD MXN', '% s/Ventas'],
    rows
  );
  return 'Estado de Resultados exportado en CSV';
}
