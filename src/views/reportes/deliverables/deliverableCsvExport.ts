import { strToU8, zipSync } from 'fflate';
import { downloadBlobFile } from '../../../lib/formatters';
import { buildConciliacionBancariaCsvRows } from '../../../lib/excel-bancarios-cxc-sheets';
import type { DeliverableBrandingConfig } from '../../../lib/deliverable-branding';
import {
  buildBalanceGeneralCsvRows,
  buildBalanzaCsvRows,
  buildEstadoResultadosCsvRows,
  buildPapelFiscalCsvRows,
  buildResumenEjecutivoCsvRows
} from '../../../shared/engine/deliverables-summary.helper';
import type { ExecutiveFinancialRatios } from '../../../shared/engine/financial-ratios.engine';
import type {
  BankReconciliationResponse,
  Company,
  CxcCxpAgingResponse,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse
} from '../../../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../../../shared/types/extended-statements.types';
import {
  buildAgingResumenCsv,
  buildAgingTopContrapartesCsv,
  buildCambiosCapitalNifB4Csv,
  buildComparativoAnualCsv,
  buildCsvContent,
  buildFlujosNifB2Csv
} from './deliverableCsvNifHelpers';

export { buildPapelFiscalCsvRows };

const withCsvBanner = (
  rows: Array<Array<string | number>>,
  cols: number,
  tag: string,
  msg: string
): Array<Array<string | number>> => [[tag, msg, ...Array(Math.max(0, cols - 2)).fill('')], ...rows];

export function exportAllDeliverablesCsv({
  reportsData, prevMonthIncomeStatement, fiscalData, extendedStatements, agingData, bankReconciliations,
  company, year, period, formatVerticalPct,
  hideZeroAccounts = false, includeCoverRatios = false, includeBalanza = true, includeResultados = true,
  includeBalance = true, includeDia17 = true, includeNifAging = true,
  branding, ratios, selectedSegmentLabel
}: {
  reportsData: FinancialStatementsResponse | null | undefined;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  fiscalData: FiscalWorkpaperResponse | null | undefined;
  extendedStatements?: ExtendedFinancialStatementsResponse | null;
  agingData?: CxcCxpAgingResponse | null;
  bankReconciliations?: BankReconciliationResponse[] | null;
  company: Company; year: number; period: number;
  formatVerticalPct: (amount: number, base: number) => string;
  hideZeroAccounts?: boolean; includeCoverRatios?: boolean; includeBalanza?: boolean;
  includeResultados?: boolean; includeBalance?: boolean; includeDia17?: boolean; includeNifAging?: boolean;
  branding?: Partial<DeliverableBrandingConfig> | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}): boolean {
  if (!reportsData) return false;
  const files: Record<string, Uint8Array> = {};
  const addCsv = (
    name: string,
    headers: string[],
    rows: Array<Array<string | number>>,
    consolidatedOnly = false
  ) => {
    const finalRows = selectedSegmentLabel
      ? withCsvBanner(
          rows,
          headers.length,
          consolidatedOnly ? 'AVISO' : 'SEGMENTO',
          consolidatedOnly
            ? `${selectedSegmentLabel} — Cifras consolidadas a nivel RFC (no segmentables)`
            : selectedSegmentLabel
        )
      : rows;
    files[name] = strToU8(buildCsvContent(headers, finalRows));
  };

  if (includeCoverRatios) {
    files['Resumen_Ejecutivo.csv'] = strToU8(
      buildCsvContent(
        ['Sección', 'Concepto', 'Detalle / Fórmula', 'Valor / Resultado'],
        buildResumenEjecutivoCsvRows({ reportsData, fiscalData, company, year, period, branding, ratios, selectedSegmentLabel })
      )
    );
  }

  if (includeBalanza) {
    addCsv(
      'Balanza_Comprobacion.csv',
      ['Código Cuenta', 'Nombre de la Cuenta', 'Agrupador SAT', 'Naturaleza', 'Nivel', 'Saldo Inicial', 'Cargos (Debe)', 'Abonos (Haber)', 'Saldo Final'],
      buildBalanzaCsvRows(reportsData.trialBalance, hideZeroAccounts)
    );
  }

  if (includeResultados) {
    addCsv(
      'Estado_Resultados.csv',
      ['Rubro Contable', 'Código', 'Nombre Cuenta', 'Del Mes MXN', '% Vert. Mes', 'Mes Ant. MXN', 'Var. MoM %', 'Acum. Ejercicio MXN', '% s/Ventas YTD'],
      buildEstadoResultadosCsvRows({ reportsData, prevMonthIncomeStatement, period, hideZeroAccounts, formatVerticalPct })
    );
  }

  if (includeBalance) {
    addCsv(
      'Balance_General.csv',
      ['Clasificación', 'Código', 'Nombre Cuenta', 'Saldo Final MXN'],
      buildBalanceGeneralCsvRows(reportsData, hideZeroAccounts)
    );
  }

  if (includeDia17 && fiscalData) {
    addCsv('Papel_Fiscal.csv', ['Concepto Fiscal', 'Fundamento Legal / Base', 'Importe Determinado MXN'], buildPapelFiscalCsvRows(company, fiscalData), true);
  }

  if (includeNifAging && extendedStatements) {
    for (const [name, sheet] of [
      ['Flujos_NIF_B2.csv', buildFlujosNifB2Csv(extendedStatements)],
      ['Cambios_Capital_NIF_B4.csv', buildCambiosCapitalNifB4Csv(extendedStatements)],
      ['Comparativo_Anual.csv', buildComparativoAnualCsv(extendedStatements)]
    ] as const) {
      addCsv(name, sheet.headers, sheet.rows as Array<Array<string | number>>);
    }
  }

  if (includeNifAging && bankReconciliations && bankReconciliations.length > 0) {
    addCsv('Conciliacion_Bancaria.csv', ['Cuenta Bancaria', 'Sección / Origen', 'Concepto', 'Ref. / Póliza', 'Fecha', 'Cargo / Saldo MXN', 'Abono MXN'], buildConciliacionBancariaCsvRows(bankReconciliations), true);
  }

  if (includeNifAging && agingData) {
    const resumen = buildAgingResumenCsv(agingData);
    addCsv('Antiguedad_Resumen.csv', resumen.headers, resumen.rows as Array<Array<string | number>>, true);
    const topContrapartes = buildAgingTopContrapartesCsv(agingData);
    addCsv('Antiguedad_Top_Contrapartes.csv', topContrapartes.headers, topContrapartes.rows as Array<Array<string | number>>, true);
  }

  if (Object.keys(files).length === 0) return false;

  const safeRfc = (company.rfc || 'EMPRESA').replace(/[^a-zA-Z0-9_-]/g, '');
  const periodCode = `P${String(period).padStart(2, '0')}`;
  const zipped = zipSync(files, { level: 6 });
  const zipBuffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
  downloadBlobFile(`Paquete_CSV_${safeRfc}_${year}_${periodCode}.zip`, zipBuffer, 'application/zip');
  return true;
}
