import { formatCurrency } from '../../../lib/formatters';
import type { AccountWithBalance, FinancialStatementsResponse } from '../../../shared/types';

export const fmtPct = (amount: number, base: number) =>
  !base || Math.abs(base) < 0.01 ? '0.0%' : `${((amount / base) * 100).toFixed(1)}%`;

export const fmtVarPct = (cur: number, prev: number, period?: number) => {
  if (period === 13) return '—';
  return Math.abs(prev) < 0.01 ? 'N/A' : `${cur >= prev ? '+' : ''}${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;
};

export function getMomVarianceColorClass(
  mesVal: number,
  prevMesVal: number,
  period: number,
  inverse = false
): string {
  if (period === 13) return 'text-slate-600';
  const delta = mesVal - prevMesVal;
  if (Math.abs(delta) < 0.01) return 'text-slate-600';
  const isFavorable = inverse ? delta < 0 : delta > 0;
  return isFavorable ? 'text-emerald-800' : 'text-red-700';
}

const signedYtd = (acc: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  acc.nature === expected ? acc.finalBalance : -acc.finalBalance;

const signedMes = (acc: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  expected === 'ACREEDORA' ? acc.periodCredits - acc.periodCharges : acc.periodCharges - acc.periodCredits;

export function crearFilasResultados({
  period, hideZeroAccounts, incomeStatement, mesSales, prevAccMap
}: {
  period: number;
  hideZeroAccounts: boolean;
  incomeStatement: FinancialStatementsResponse['incomeStatement'];
  mesSales: number;
  prevAccMap: Map<string, AccountWithBalance>;
}) {
  const numCellClass = 'py-1 px-2 text-right font-mono tabular-nums whitespace-nowrap text-[11px]';

  const renderSectionHeader = (title: string) => (
    <tr className="bg-slate-100 border-y border-slate-200">
      <th colSpan={7} scope="colgroup" className="px-3 py-1.5 text-left font-bold uppercase text-[11px] text-slate-800">
        {title}
      </th>
    </tr>
  );

  const renderRows = (items: AccountWithBalance[], expected: 'ACREEDORA' | 'DEUDORA') =>
    items
      .filter((a) => {
        if (!hideZeroAccounts) return true;
        const prevAcc = prevAccMap.get(a.code);
        const prevMesVal = prevAcc ? signedMes(prevAcc, expected) : 0;
        return (
          Math.abs(a.finalBalance) >= 0.01 ||
          Math.abs(signedMes(a, expected)) >= 0.01 ||
          Math.abs(prevMesVal) >= 0.01
        );
      })
      .map((a) => {
        const ytdVal = signedYtd(a, expected);
        const mesVal = signedMes(a, expected);
        const prevAcc = prevAccMap.get(a.code);
        const prevMesVal = prevAcc ? signedMes(prevAcc, expected) : 0;
        return (
          <tr key={a.id} className={a.level === 2 ? 'font-bold text-slate-900 bg-slate-50/70' : 'text-slate-700'}>
            <td className={`py-1 pr-2 ${a.level === 2 ? 'pl-2 font-semibold' : 'pl-6 text-slate-600'}`}>
              <span className="font-mono whitespace-nowrap mr-1.5">{a.code}</span>
              <span>— {a.name}</span>
            </td>
            <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-600'}`}>{formatCurrency(mesVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
            <td className={`${numCellClass} text-slate-600`}>{formatCurrency(prevMesVal)}</td>
            <td
              className={`${numCellClass} ${getMomVarianceColorClass(mesVal, prevMesVal, period, expected === 'DEUDORA')}`}
              title={period === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
            >
              {fmtVarPct(mesVal, prevMesVal, period)}
            </td>
            <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700 font-semibold' : a.level === 2 ? 'font-bold text-slate-900' : 'text-slate-700'}`}>{formatCurrency(ytdVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(ytdVal, incomeStatement.totalIngresos)}</td>
          </tr>
        );
      });

  const renderSubtotal = (label: string, mesVal: number, prevMesVal: number, ytdVal: number, emphasize = false, inverseVariance = false) => (
    <tr className={`border-t border-slate-300 font-bold ${emphasize ? 'bg-slate-50 text-slate-900' : 'text-slate-800'}`}>
      <th scope="row" className="py-1.5 px-2 text-left">{label}</th>
      <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-700'}`}>{formatCurrency(mesVal)}</td>
      <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
      <td className={`${numCellClass} text-slate-600`}>{formatCurrency(prevMesVal)}</td>
      <td
        className={`${numCellClass} ${getMomVarianceColorClass(mesVal, prevMesVal, period, inverseVariance)}`}
        title={period === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
      >
        {fmtVarPct(mesVal, prevMesVal, period)}
      </td>
      <td className={`${numCellClass} font-extrabold ${ytdVal < 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatCurrency(ytdVal)}</td>
      <td className={`${numCellClass} text-slate-600`}>{fmtPct(ytdVal, incomeStatement.totalIngresos)}</td>
    </tr>
  );
  return { renderSectionHeader, renderRows, renderSubtotal };
}
