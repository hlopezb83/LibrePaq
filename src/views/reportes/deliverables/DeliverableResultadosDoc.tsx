import { formatIncomePeriodLabel } from '../../../shared/date-utils';
import type { Company, AccountWithBalance, FinancialStatementsResponse } from '../../../shared/types';
export { getMomVarianceColorClass } from './filasResultados';
import { ResumenResultados } from './ResumenResultados';

interface DeliverableResultadosDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  hideZeroAccounts?: boolean;
  incomeStatement: FinancialStatementsResponse['incomeStatement'];
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

export function prepararResultados({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  issuanceCity, issuanceDate, hideZeroAccounts = false, incomeStatement,
  prevMonthIncomeStatement, auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableResultadosDocProps) {
  const periodLabel = formatIncomePeriodLabel(year, period, mesNombre);
  const p = incomeStatement.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const mesSales = p?.totalIngresos ?? 0;
  const utilOp = incomeStatement.utilidadOperativa ?? incomeStatement.utilidadBruta - incomeStatement.totalGastos;
  const pUtilOp = p?.utilidadOperativa ?? (p ? p.utilidadBruta - p.totalGastos : 0);
  const pmUtilOp = pm?.utilidadOperativa ?? (pm ? pm.utilidadBruta - pm.totalGastos : 0);
  const rifProductos = incomeStatement.rifProductos ?? [];
  const rifGastos = incomeStatement.rifGastos ?? [];
  const rifNeto = incomeStatement.rifNeto ?? 0;
  const pRifNeto = p?.rifNeto ?? 0;
  const pmRifNeto = pm?.rifNeto ?? 0;
  const uai = incomeStatement.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const pUai = p?.utilidadAntesImpuestos ?? pUtilOp + pRifNeto;
  const pmUai = pm?.utilidadAntesImpuestos ?? pmUtilOp + pmRifNeto;
  const totalIsr = incomeStatement.totalIsr ?? 0;
  const pIsr = p?.totalIsr ?? 0;
  const pmIsr = pm?.totalIsr ?? 0;
  const isLoss = incomeStatement.utilidadNeta < 0;

  const prevAccMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos, prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos, prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [], prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevAccMap.set(a.code, a);
    }
  }

  return {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    hideZeroAccounts, incomeStatement, auditorName, auditorCedula, legalRepName,
    legalRepTitle, selectedSegmentLabel, periodLabel, p, pm, mesSales, utilOp, pUtilOp,
    pmUtilOp, rifProductos, rifGastos, rifNeto, pRifNeto, pmRifNeto, uai, pUai, pmUai,
    totalIsr, pIsr, pmIsr, isLoss, prevAccMap
  };
}

export function DeliverableResultadosDoc(props: DeliverableResultadosDocProps) {
  const estado = prepararResultados(props);
  return <ResumenResultados {...estado} />;
}
