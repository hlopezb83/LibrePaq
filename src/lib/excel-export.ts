import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { type ExecutiveFinancialRatios } from '../shared/engine/financial-ratios.engine';
import type { BankReconciliationResponse, Company, CxcCxpAgingResponse, FinancialStatementsResponse, FiscalWorkpaperResponse } from '../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../shared/types/extended-statements.types';
import { buildAgingCxcCxpSheetData, buildConciliacionBancariaSheetData } from './excel-bancarios-cxc-sheets';
import { buildBalanceGeneralSheetData, buildBalanzaSheetData, buildEstadoResultadosSheetData } from './excel-deliverable-sheets';
import { buildDia17SheetData } from './excel-dia17-sheet';
import { xStr } from './excel-celdas';
import { buildCashFlowSheetData, buildComparativeSheetData, buildEquityChangesSheetData, exportExtendedStatementsXlsx } from './excel-extended-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';
export { type AccountLedgerData, exportAccountLedgerXlsx } from './excel-auxiliar';
import { type ExecutiveDeliverableKpis, buildResumenEjecutivoSheetData } from './excel-resumen';
export { type ExecutiveDeliverableKpis, resolveKpisFromReports, buildResumenEjecutivoSheetData } from './excel-resumen';

export { exportExtendedStatementsXlsx };

export interface WorkbookSheetSpec {
  sheet: string;
  data: SheetData;
  columns: Array<{ width: number }>;
}

export interface ExportDeliverablesParams {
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
  hideZeroAccounts?: boolean;
  includeCoverRatios?: boolean;
  includeBalanza?: boolean;
  includeResultados?: boolean;
  includeBalance?: boolean;
  includeDia17?: boolean;
  includeNifAging?: boolean;
  branding?: Partial<DeliverableBrandingConfig> | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}

export interface ExportDeliverablesXlsxParams extends ExportDeliverablesParams {
  mesNombre?: string;
  kpis?: ExecutiveDeliverableKpis | null;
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
