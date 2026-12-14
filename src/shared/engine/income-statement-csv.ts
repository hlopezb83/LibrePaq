import { sanitizeSpreadsheetText } from '../date-utils';
import type { Company } from '../types';
import { type IncomeStatement12ColAccountRow, type IncomeStatement12ColSummaryLine, type IncomeStatement12ColData } from './income-statement-columns';

function escapeCsvCell(val: string | number): string {
  if (typeof val === 'number') return String(val);
  const str = sanitizeSpreadsheetText(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const formatSummaryCsvRow = (label: string, s: IncomeStatement12ColSummaryLine): Array<string | number> => [
  label, ...s.months, s.annualTotal, `${s.pctOfSales.toFixed(1)}%`
];

const formatAccountCsvRow = (r: IncomeStatement12ColAccountRow): Array<string | number> => [
  `${r.code} ${r.name}`, ...r.months, r.annualTotal, `${r.pctOfSales.toFixed(1)}%`
];

/**
 * Genera el CSV UTF-8 con BOM del Estado de Resultados 12 Columnas (15 columnas: Cuenta, Ene..Dic, Total Anual, % Ventas).
 */
export function buildIncomeStatement12ColCsv(
  data: IncomeStatement12ColData,
  company: Pick<Company, 'name' | 'rfc'>,
  segmentLabel?: string | null
): string {
  const headers = ['Cuenta', ...data.monthLabels, 'Total Anual', '% Ventas'];
  const t = data.totals;
  const rows: Array<Array<string | number>> = [
    ...data.ingresos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Ingresos Netos', t.ingresos),
    ...data.costos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Costo de Ventas', t.costos),
    formatSummaryCsvRow(t.utilidadBruta.annualTotal < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', t.utilidadBruta),
    ...data.gastos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Gastos de Operación', t.gastos),
    formatSummaryCsvRow(
      t.utilidadOperativa.annualTotal < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación',
      t.utilidadOperativa
    ),
    ...data.rifProductos.map(formatAccountCsvRow),
    ...data.rifGastos.map(formatAccountCsvRow),
    ...(data.rifProductos.length > 0 || data.rifGastos.length > 0 || t.rifNeto.annualTotal !== 0
      ? [formatSummaryCsvRow('(=) RIF Neto (702 - 701)', t.rifNeto)]
      : []),
    formatSummaryCsvRow(
      t.utilidadAntesImpuestos.annualTotal < 0 ? '(=) Pérdida antes de Impuestos' : '(=) Utilidad antes de Impuestos',
      t.utilidadAntesImpuestos
    ),
    ...data.isrEjercicio.map(formatAccountCsvRow),
    ...(data.isrEjercicio.length > 0 || t.isr.annualTotal !== 0
      ? [formatSummaryCsvRow('Total ISR del Ejercicio', t.isr)]
      : []),
    formatSummaryCsvRow(
      t.utilidadNeta.annualTotal < 0 ? '(=) Pérdida Neta del Ejercicio' : '(=) Utilidad Neta del Ejercicio',
      t.utilidadNeta
    ),
    [
      'Empresa / Segmento', `${company.name} (${company.rfc})`, `Ejercicio ${data.year}`,
      segmentLabel?.trim() || 'Consolidado', '', '', '', '', '', '', '', '', '', '', ''
    ]
  ];
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}
