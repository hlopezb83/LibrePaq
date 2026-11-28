import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import type {
  IncomeStatement12ColAccountRow,
  IncomeStatement12ColData,
  IncomeStatement12ColSummaryLine
} from '../shared/engine/income-statement-12m.engine';
import type { Company } from '../shared/types';
import { buildSignatureFooterRows, xNum, xStr } from './excel-deliverable-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

function mapAccountRow(row: IncomeStatement12ColAccountRow): SheetData[number] {
  return [
    xStr(`${row.code} ${row.name}`),
    ...row.months.map((m) => xNum(m)),
    xNum(row.annualTotal),
    xNum(row.pctOfSales / 100, false, '0.0%')
  ];
}

function mapSummaryRow(label: string, summary: IncomeStatement12ColSummaryLine): SheetData[number] {
  return [
    xStr(label, true),
    ...summary.months.map((m) => xNum(m, true)),
    xNum(summary.annualTotal, true),
    xNum(summary.pctOfSales / 100, true, '0.0%')
  ];
}

function hasSummaryActivity(summary: IncomeStatement12ColSummaryLine): boolean {
  return Math.abs(summary.annualTotal) >= 0.01 || summary.months.some((v) => Math.abs(v) >= 0.01);
}

/**
 * Construye los datos de la hoja Excel del Estado de Resultados 12 Columnas (Ene–Dic)
 * con membrete de despacho y pie de firmas oficiales.
 */
export function buildEr12ColSheetData(
  data: IncomeStatement12ColData,
  company: Company,
  branding?: Partial<DeliverableBrandingConfig> | null,
  segmentLabel?: string | null
): SheetData {
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const segText = segmentLabel?.trim() || 'Consolidado';
  const { totals } = data;
  const showRif =
    data.rifProductos.length > 0 || data.rifGastos.length > 0 || hasSummaryActivity(totals.rifNeto);
  const showIsr = data.isrEjercicio.length > 0 || hasSummaryActivity(totals.isr);

  return [
    [xStr(`${firmHeader} — ESTADO DE RESULTADOS 12 COLUMNAS (ENE–DIC ${data.year})`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | Segmento: ${segText}`, true)],
    [xStr(`Régimen Fiscal: ${company.regimenFiscal} | Cifras expresadas en MXN`)],
    [],
    [
      { value: 'Cuenta', fontWeight: 'bold' as const },
      ...data.monthLabels.map((mes) => ({ value: mes, fontWeight: 'bold' as const, align: 'right' as const })),
      { value: 'Total Anual', fontWeight: 'bold' as const, align: 'right' as const },
      { value: '% Ventas', fontWeight: 'bold' as const, align: 'right' as const }
    ],
    [xStr('(+) INGRESOS OPERATIVOS (VENTAS NETAS)', true)],
    ...data.ingresos.map(mapAccountRow),
    mapSummaryRow('Total de Ingresos Netos', totals.ingresos),
    [xStr('(-) COSTO DE VENTAS Y SERVICIOS', true)],
    ...data.costos.map(mapAccountRow),
    mapSummaryRow('Total Costo de Ventas', totals.costos),
    mapSummaryRow(
      totals.utilidadBruta.annualTotal < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta',
      totals.utilidadBruta
    ),
    [xStr('(-) GASTOS GENERALES DE OPERACIÓN', true)],
    ...data.gastos.map(mapAccountRow),
    mapSummaryRow('Total Gastos de Operación', totals.gastos),
    mapSummaryRow(
      totals.utilidadOperativa.annualTotal < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación',
      totals.utilidadOperativa
    ),
    ...(showRif
      ? [
          [xStr('(+/-) RESULTADO INTEGRAL DE FINANCIAMIENTO (RIF: 702 − 701)', true)],
          ...data.rifProductos.map(mapAccountRow),
          ...data.rifGastos.map(mapAccountRow),
          mapSummaryRow('(=) RIF Neto', totals.rifNeto)
        ]
      : []),
    mapSummaryRow(
      totals.utilidadAntesImpuestos.annualTotal < 0
        ? '(=) Pérdida antes de Impuestos (UAI)'
        : '(=) Utilidad antes de Impuestos (UAI)',
      totals.utilidadAntesImpuestos
    ),
    ...(showIsr
      ? [
          [xStr('(-) PROVISIÓN DE IMPUESTO A LA UTILIDAD (ISR NIF D-4)', true)],
          ...data.isrEjercicio.map(mapAccountRow),
          mapSummaryRow('Total ISR del Ejercicio', totals.isr)
        ]
      : []),
    mapSummaryRow(
      totals.utilidadNeta.annualTotal < 0 ? '(=) Pérdida Neta del Ejercicio' : '(=) Utilidad Neta del Ejercicio',
      totals.utilidadNeta
    ),
    ...buildSignatureFooterRows(branding)
  ];
}

/**
 * Exporta a Excel (.xlsx) el Estado de Resultados 12 Columnas (Ene–Dic).
 */
export async function exportEr12ColXlsx(params: {
  data: IncomeStatement12ColData;
  company: Company;
  branding?: Partial<DeliverableBrandingConfig> | null;
  segmentLabel?: string | null;
}): Promise<string> {
  const { data, company, branding, segmentLabel } = params;
  const sheetData = buildEr12ColSheetData(data, company, branding, segmentLabel);
  const safeRfc = company.rfc.replace(/[^a-zA-Z0-9]/g, '');
  const segSlug = segmentLabel?.trim()
    ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
    : '';
  const fileName = `Estado_Resultados_12M_${safeRfc}_${data.year}${segSlug}.xlsx`;
  await writeXlsx([
    {
      sheet: 'ER 12 Meses',
      data: sheetData,
      columns: [
        { width: 38 },
        ...Array.from({ length: 12 }, () => ({ width: 14 })),
        { width: 16 },
        { width: 11 }
      ]
    }
  ]).toFile(fileName);
  return fileName;
}
