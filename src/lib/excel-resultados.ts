import type { SheetData } from 'write-excel-file/browser';
import { formatIncomePeriodLabel } from '../shared/date-utils';
import type { Company, FinancialStatementsResponse } from '../shared/types';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';
import { xStr, xNum, buildSignatureFooterRows } from './excel-celdas';
import { incomeRows } from '../shared/engine/deliverables-financial-statements';

export function buildEstadoResultadosSheetData(
  reportsData: FinancialStatementsResponse,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  formatVerticalPct: (amount: number, base: number) => string,
  hideZeroAccounts: boolean,
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const cutoff = formatIncomePeriodLabel(year, period, mesLabel);
  const rows = incomeRows({ reportsData, prevMonthIncomeStatement, period, hideZeroAccounts, formatVerticalPct }, 'excel');
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';

  return [
    [xStr(`${firmHeader} — ESTADO DE RESULTADOS INTEGRAL (NIF B-3)`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr('Comparativo Del Mes, Mes Anterior (MoM) y Acumulado YTD • Cifras en MXN')],
    [],
    [
      { value: 'Rubro Contable', fontWeight: 'bold' },
      { value: 'Código', fontWeight: 'bold' },
      { value: 'Nombre Cuenta', fontWeight: 'bold' },
      { value: 'Del Mes MXN', fontWeight: 'bold', align: 'right' },
      { value: '% Vert. Mes', fontWeight: 'bold', align: 'right' },
      { value: 'Mes Ant. MXN', fontWeight: 'bold', align: 'right' },
      { value: 'Var. MoM %', fontWeight: 'bold', align: 'right' },
      { value: 'Acumulado YTD MXN', fontWeight: 'bold', align: 'right' },
      { value: '% s/Ventas YTD', fontWeight: 'bold', align: 'right' }
    ],
    ...rows.map(({ cells, subtotal }) => {
      const [label, code, name, month, monthPct, prior, change, yearTotal, yearPct] = cells;
      return [
        xStr(label, subtotal), xStr(code), xStr(name, subtotal), xNum(month, subtotal), xStr(monthPct, subtotal),
        xNum(prior, subtotal), xStr(change, subtotal), xNum(yearTotal, subtotal), xStr(yearPct, subtotal)
      ];
    }),
    ...buildSignatureFooterRows(branding)
  ];
}
