import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel, getFirstDateForPeriod, sanitizeSpreadsheetText } from '../shared/date-utils';
import {
  computeExecutiveFinancialRatios,
  type ExecutiveFinancialRatios
} from '../shared/engine/financial-ratios.engine';
import type {
  BankReconciliationResponse, Company, CxcCxpAgingResponse, FinancialStatementsResponse, FiscalWorkpaperResponse
} from '../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../shared/types/extended-statements.types';
import { buildAgingCxcCxpSheetData, buildConciliacionBancariaSheetData } from './excel-bancarios-cxc-sheets';
import {
  buildBalanceGeneralSheetData, buildBalanzaSheetData, buildDia17SheetData,
  buildEstadoResultadosSheetData, buildSignatureFooterRows, sumCashAndBanks101To103, xNum, xStr
} from './excel-deliverable-sheets';
import {
  buildCashFlowSheetData, buildComparativeSheetData, buildEquityChangesSheetData, exportExtendedStatementsXlsx
} from './excel-extended-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

export { exportExtendedStatementsXlsx };

interface AccountLedgerEntry {
  fecha: string;
  tipoPoliza: string;
  folioPoliza: number;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cfdiUuid?: string | null;
  cargo: number;
  abono: number;
  runningBalance: number;
}

export interface AccountLedgerData {
  companyId?: string;
  ejercicio: number;
  periodo: number;
  initialBalance: number;
  account: { code: string; name: string };
  entries: AccountLedgerEntry[];
}

export interface WorkbookSheetSpec {
  sheet: string;
  data: SheetData;
  columns: Array<{ width: number }>;
}

const sCell = (val: string | null | undefined) => ({
  type: String,
  value: sanitizeSpreadsheetText(val ?? '')
});

export async function exportAccountLedgerXlsx(
  data: AccountLedgerData,
  mesNombre: string,
  companyRfc: string
): Promise<void> {
  const safeRfc = sanitizeSpreadsheetText(companyRfc);
  const safeAccName = sanitizeSpreadsheetText(data.account.name);
  const rows: SheetData = [
    [{ value: 'LIBREPAQ PRO ERP — TARJETA AUXILIAR DE MAYOR', fontWeight: 'bold' }],
    [{ value: `Empresa RFC: ${safeRfc} | Periodo: ${mesNombre} ${data.ejercicio}`, fontWeight: 'bold' }],
    [{ value: `Cuenta: ${data.account.code} - ${safeAccName}`, fontWeight: 'bold' }],
    [],
    [
      { value: 'Fecha', fontWeight: 'bold', align: 'center' }, { value: 'Póliza', fontWeight: 'bold', align: 'center' },
      { value: 'Código Cuenta', fontWeight: 'bold' }, { value: 'Nombre Cuenta', fontWeight: 'bold' },
      { value: 'Referencia', fontWeight: 'bold' }, { value: 'Concepto', fontWeight: 'bold' },
      { value: 'UUID CFDI', fontWeight: 'bold' }, { value: 'Cargo (Debe)', fontWeight: 'bold', align: 'right' },
      { value: 'Abono (Haber)', fontWeight: 'bold', align: 'right' }, { value: 'Saldo Progresivo', fontWeight: 'bold', align: 'right' }
    ],
    [
      sCell(getFirstDateForPeriod(data.ejercicio, data.periodo)), sCell('SALDO INICIAL'),
      sCell(data.account.code), sCell(data.account.name), sCell('APERTURA'),
      sCell(`Saldo Inicial al inicio de ${mesNombre} ${data.ejercicio}`), sCell(''),
      { type: Number, value: 0, format: '$#,##0.00' }, { type: Number, value: 0, format: '$#,##0.00' },
      { type: Number, value: data.initialBalance, format: '$#,##0.00', fontWeight: 'bold' }
    ]
  ];

  let totalCargos = 0;
  let totalAbonos = 0;

  for (const e of data.entries) {
    totalCargos += e.cargo;
    totalAbonos += e.abono;
    rows.push([
      sCell(e.fecha),
      sCell(`${e.tipoPoliza} #${e.folioPoliza}`),
      sCell(e.accountCode),
      sCell(e.accountName),
      sCell(e.referencia),
      sCell(e.concepto),
      sCell(e.cfdiUuid || ''),
      { type: Number, value: e.cargo, format: '$#,##0.00' },
      { type: Number, value: e.abono, format: '$#,##0.00' },
      { type: Number, value: e.runningBalance, format: '$#,##0.00' }
    ]);
  }

  rows.push([
    { type: String, value: 'TOTALES DEL PERIODO', fontWeight: 'bold' },
    sCell(''), sCell(''), sCell(''), sCell(''), sCell(''), sCell(''),
    { type: Number, value: totalCargos, format: '$#,##0.00', fontWeight: 'bold' },
    { type: Number, value: totalAbonos, format: '$#,##0.00', fontWeight: 'bold' },
    { type: Number, value: data.entries.length > 0 ? (data.entries[data.entries.length - 1]?.runningBalance ?? 0) : data.initialBalance, format: '$#,##0.00', fontWeight: 'bold' }
  ]);

  const fileName = `Mayor_${data.account.code.replace(/[^a-zA-Z0-9-]/g, '_')}_${data.ejercicio}_P${String(data.periodo).padStart(2, '0')}.xlsx`;
  await writeXlsx([{
    sheet: 'Mayor',
    data: rows,
    columns: [14, 16, 16, 28, 16, 36, 38, 18, 18, 18].map((width) => ({ width }))
  }]).toFile(fileName);
}

export interface ExecutiveDeliverableKpis {
  ventasMes?: number;
  ingresosAcumulados?: number;
  costosGastosMes?: number;
  costosGastosAcumulados?: number;
  utilidadNeta?: number;
  saldoBancos?: number;
  totalActivo?: number;
  obligacionDia17?: number;
}

export interface ExportDeliverablesXlsxParams {
  reportsData: FinancialStatementsResponse | null | undefined;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  fiscalData: FiscalWorkpaperResponse | null | undefined;
  company: Company;
  year: number;
  period: number;
  formatVerticalPct: (amount: number, base: number) => string;
  extendedStatements?: ExtendedFinancialStatementsResponse | null;
  bankReconciliations?: BankReconciliationResponse[] | null;
  agingData?: CxcCxpAgingResponse | null;
  mesNombre?: string;
  hideZeroAccounts?: boolean;
  includeCoverRatios?: boolean;
  includeBalanza?: boolean;
  includeResultados?: boolean;
  includeBalance?: boolean;
  includeDia17?: boolean;
  includeNifAging?: boolean;
  branding?: Partial<DeliverableBrandingConfig> | null;
  kpis?: ExecutiveDeliverableKpis | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}

const fmtRatioVal = (val: number | null, suffix: string): string =>
  val === null ? 'S/D' : `${val.toFixed(suffix === '%' ? 1 : 2)}${suffix}`;

export function resolveKpisFromReports(
  reportsData: FinancialStatementsResponse,
  fiscalData: FiscalWorkpaperResponse | null | undefined,
  kpis?: ExecutiveDeliverableKpis | null
): Required<ExecutiveDeliverableKpis> {
  const er = reportsData.incomeStatement;
  const bs = reportsData.balanceSheet;
  const p = er.periodTotals;
  const defaultSaldoBancos = sumCashAndBanks101To103(reportsData.trialBalance);

  return {
    ventasMes: kpis?.ventasMes ?? (p?.totalIngresos ?? 0),
    ingresosAcumulados: kpis?.ingresosAcumulados ?? er.totalIngresos,
    costosGastosMes: kpis?.costosGastosMes ?? ((p?.totalCostos ?? 0) + (p?.totalGastos ?? 0)),
    costosGastosAcumulados: kpis?.costosGastosAcumulados ?? (er.totalCostos + er.totalGastos),
    utilidadNeta: kpis?.utilidadNeta ?? er.utilidadNeta,
    saldoBancos: kpis?.saldoBancos ?? defaultSaldoBancos,
    totalActivo: kpis?.totalActivo ?? bs.totalActivo,
    obligacionDia17: kpis?.obligacionDia17 ?? (fiscalData?.resumenLineaCapturaSat.totalEstimadoDia17 ?? 0)
  };
}

export function buildResumenEjecutivoSheetData(params: {
  reportsData: FinancialStatementsResponse;
  fiscalData: FiscalWorkpaperResponse | null | undefined;
  company: Company;
  year: number;
  period: number;
  mesLabel: string;
  branding?: Partial<DeliverableBrandingConfig> | null;
  kpis?: ExecutiveDeliverableKpis | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}): SheetData {
  const { reportsData, fiscalData, company, year, period, mesLabel, branding, kpis, ratios, selectedSegmentLabel } = params;
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const resolvedKpis = resolveKpisFromReports(reportsData, fiscalData, kpis);
  const r = ratios ?? computeExecutiveFinancialRatios(reportsData);
  const defaultNotes = `Los estados financieros adjuntos ${cutoff.toLowerCase()} fueron preparados conforme a las Normas de Información Financiera (NIF B-2, B-3, B-4 y B-6) y conciliados contra los CFDI 4.0 vigentes en la Bóveda ADD y la Cédula de Impuestos Federales Día 17.`;
  const notes = branding?.accountantNotes?.trim() || defaultNotes;

  const kpiRows: SheetData = ([
    ['Ventas del Mes', 'Ingresos Netos del Periodo', resolvedKpis.ventasMes, false],
    ['Ingresos Netos (Acum. Ejerc.)', 'Acumulado del Ejercicio', resolvedKpis.ingresosAcumulados, false],
    ['Costos y Gastos (Mes)', 'Costo de Ventas + Gastos Operativos', resolvedKpis.costosGastosMes, false],
    ['Costos y Gastos (Acum.)', 'Acumulado del Ejercicio', resolvedKpis.costosGastosAcumulados, false],
    [resolvedKpis.utilidadNeta < 0 ? 'Pérdida Neta (Acum. Ejerc.)' : 'Utilidad Neta (Acum. Ejerc.)', 'Resultado Neto Contable (NIF B-3)', resolvedKpis.utilidadNeta, true],
    ['Efectivo y Bancos (101–103)', 'Disponibilidades al Cierre', resolvedKpis.saldoBancos, false],
    ['Total Activo (NIF B-6)', 'Situación Financiera', resolvedKpis.totalActivo, true],
    ['Obligación SAT Día 17', 'Estimación Total Línea de Captura', fiscalData || kpis?.obligacionDia17 != null ? resolvedKpis.obligacionDia17 : null, true]
  ] as const).map(([label, ref, val, bold]) => [xStr(label), xStr(ref), val === null ? xStr('No disponible') : xNum(val, bold)]);

  const ratioRows: SheetData = ([
    ['Razón de Liquidez (Circulante)', 'Activo Circulante / Pasivo Corto Plazo', fmtRatioVal(r.razonCirculante, 'x'), 'Capacidad de pago inmediato'],
    ['Prueba Ácida', '(Activo Circulante − Inventarios) / Pasivo CP', fmtRatioVal(r.pruebaAcida, 'x'), 'Liquidez sin depender de inventario'],
    ['Capital de Trabajo Neto', 'Activo Circulante − Pasivo Corto Plazo', null, 'Colchón operativo de corto plazo'],
    ['Nivel de Endeudamiento', 'Pasivo Total / Activo Total', fmtRatioVal(r.endeudamientoPct, '%'), 'Proporción financiada por terceros'],
    ['Apalancamiento Financiero', 'Pasivo Total / Capital Contable', fmtRatioVal(r.apalancamiento, 'x'), 'Relación deuda vs patrimonio'],
    ['Margen Bruto (NIF B-3)', 'Utilidad Bruta / Ventas Netas', fmtRatioVal(r.margenBrutoPct, '%'), 'Rentabilidad directa tras costo'],
    ['Margen Operativo (NIF B-3)', 'Utilidad de Operación / Ventas Netas', fmtRatioVal(r.margenOperativoPct, '%'), 'Eficiencia operativa antes de RIF/ISR'],
    ['Margen Neto (NIF B-3)', 'Utilidad Neta / Ventas Netas', fmtRatioVal(r.margenNetoPct, '%'), 'Rendimiento final para socios'],
    ['Rendimiento s/Capital (ROE)', 'Utilidad Neta / Capital Contable', fmtRatioVal(r.roePct, '%'), 'Retorno patrimonial acumulado']
  ] as const).map(([name, formula, formatted, note]) => [
    xStr(name),
    xStr(formula),
    formatted === null ? xNum(r.capitalTrabajoNeto, true) : xStr(formatted, true),
    xStr(note)
  ]);

  return [
    [xStr(`${firmHeader} — RESUMEN EJECUTIVO DE CIERRE CONTABLE Y FISCAL`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr(`Régimen: ${company.regimenFiscal} | C.P. ${company.codigoPostal} | Folio: DOSSIER-${year}-${String(period).padStart(2, '0')} | Cifras en MXN`)],
    ...(selectedSegmentLabel ? [[xStr(`Segmento de Negocio: ${selectedSegmentLabel} (Día 17: Cifras consolidadas a nivel RFC (no segmentables))`, true)]] : []),
    [],
    [xStr('INDICADORES FINANCIEROS Y FISCALES CLAVE', true)],
    [{ value: 'Indicador', fontWeight: 'bold' }, { value: 'Referencia', fontWeight: 'bold' }, { value: 'Importe MXN', fontWeight: 'bold', align: 'right' }],
    ...kpiRows,
    [],
    [xStr('INDICADORES Y RAZONES FINANCIERAS CLAVE (NIF A-3)', true)],
    [{ value: 'Razón Financiera', fontWeight: 'bold' }, { value: 'Fórmula', fontWeight: 'bold' }, { value: 'Resultado', fontWeight: 'bold', align: 'right' }, { value: 'Interpretación', fontWeight: 'bold' }],
    ...ratioRows,
    [],
    [xStr('NOTAS Y REVELACIONES DEL CONTADOR PÚBLICO', true)],
    [xStr(notes)],
    ...buildSignatureFooterRows(branding ?? {})
  ];
}

function withSegmentBanner(data: SheetData, segmentLabel?: string | null, consolidatedOnly = false): SheetData {
  if (!segmentLabel) return data;
  const notice = consolidatedOnly
    ? `AVISO (Segmento ${segmentLabel}): Cifras consolidadas a nivel RFC (no segmentables)`
    : `Segmento de Negocio: ${segmentLabel}`;
  const idx = Math.min(2, data.length);
  return [...data.slice(0, idx), [xStr(notice, true)], ...data.slice(idx)];
}

export function buildDeliverablesSheets(params: ExportDeliverablesXlsxParams): WorkbookSheetSpec[] {
  const {
    reportsData, prevMonthIncomeStatement, fiscalData, company, year, period, formatVerticalPct,
    extendedStatements, bankReconciliations, agingData, mesNombre,
    hideZeroAccounts = false, includeCoverRatios = false, includeBalanza = true,
    includeResultados = true, includeBalance = true, includeDia17 = Boolean(fiscalData), includeNifAging = true,
    branding, kpis, ratios, selectedSegmentLabel
  } = params;
  if (!reportsData) return [];

  const mesLabel = mesNombre || `Periodo ${String(period).padStart(2, '0')}`;
  const sheets: WorkbookSheetSpec[] = [];

  if (includeCoverRatios) {
    sheets.push({
      sheet: 'Resumen Ejecutivo',
      data: buildResumenEjecutivoSheetData({ reportsData, fiscalData, company, year, period, mesLabel, branding, kpis, ratios, selectedSegmentLabel }),
      columns: [34, 42, 20, 36].map((width) => ({ width }))
    });
  }
  if (includeBalanza) {
    sheets.push({
      sheet: 'Balanza',
      data: withSegmentBanner(buildBalanzaSheetData(reportsData, company, year, period, mesLabel, hideZeroAccounts, branding), selectedSegmentLabel),
      columns: [16, 38, 14, 12, 8, 18, 18, 18, 18].map((width) => ({ width }))
    });
  }
  if (includeResultados) {
    sheets.push({
      sheet: 'Estado de Resultados',
      data: withSegmentBanner(buildEstadoResultadosSheetData(reportsData, company, year, period, mesLabel, formatVerticalPct, hideZeroAccounts, prevMonthIncomeStatement, branding), selectedSegmentLabel),
      columns: [26, 15, 38, 16, 11, 16, 12, 18, 13].map((width) => ({ width }))
    });
  }
  if (includeBalance) {
    sheets.push({
      sheet: 'Balance General',
      data: withSegmentBanner(buildBalanceGeneralSheetData(reportsData, company, year, period, mesLabel, hideZeroAccounts, branding), selectedSegmentLabel),
      columns: [28, 16, 40, 20, 20].map((width) => ({ width }))
    });
  }
  if (includeDia17 && !fiscalData) {
    throw new Error('No se pudo cargar Día 17. Reintenta la descarga.');
  }
  if (includeDia17 && fiscalData) {
    sheets.push({
      sheet: 'Papel Dia 17',
      data: withSegmentBanner(buildDia17SheetData(fiscalData, company, year, period, mesLabel, branding), selectedSegmentLabel, true),
      columns: [{ width: 42 }, { width: 30 }, { width: 22 }]
    });
  }
  if (extendedStatements && includeNifAging) {
    sheets.push(
      { sheet: 'Flujos NIF B-2', data: withSegmentBanner(buildCashFlowSheetData(extendedStatements, mesLabel, branding), selectedSegmentLabel), columns: [28, 22, 44, 18].map((width) => ({ width })) },
      { sheet: 'Cambios Capital NIF B-4', data: withSegmentBanner(buildEquityChangesSheetData(extendedStatements, mesLabel, branding), selectedSegmentLabel), columns: [48, 20, 20, 24, 26, 24].map((width) => ({ width })) },
      { sheet: 'Comparativo Anual', data: withSegmentBanner(buildComparativeSheetData(extendedStatements, mesLabel, branding), selectedSegmentLabel), columns: [16, 38, 12, 14, 18, 24, 18, 14].map((width) => ({ width })) }
    );
  }
  if (includeNifAging && bankReconciliations && bankReconciliations.length > 0) {
    sheets.push({
      sheet: 'Conciliación Bancaria',
      data: withSegmentBanner(buildConciliacionBancariaSheetData(bankReconciliations, company, year, period, mesLabel, branding), selectedSegmentLabel, true),
      columns: [20, 40, 18, 22, 14, 18].map((width) => ({ width }))
    });
  }
  if (includeNifAging && agingData) {
    sheets.push({
      sheet: 'Antigüedad CxC-CxP',
      data: withSegmentBanner(buildAgingCxcCxpSheetData(agingData, company, year, period, mesLabel, branding), selectedSegmentLabel, true),
      columns: [24, 38, 16, 16, 18, 18].map((width) => ({ width }))
    });
  }
  return sheets;
}

export async function exportDeliverablesXlsx(params: ExportDeliverablesXlsxParams): Promise<boolean> {
  const sheets = buildDeliverablesSheets(params);
  if (sheets.length === 0) return false;
  const safeFileRfc = params.company.rfc.replace(/[^a-zA-Z0-9]/g, '');
  const fileName = `Dossier_Ejecutivo_${safeFileRfc}_${params.year}_P${String(params.period).padStart(2, '0')}.xlsx`;
  await writeXlsx(sheets).toFile(fileName);
  return true;
}
