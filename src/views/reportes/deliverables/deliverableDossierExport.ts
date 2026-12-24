import { strToU8, zipSync } from 'fflate';
import { exportDeliverablesXlsx, type ExportDeliverablesXlsxParams } from '../../../lib/excel-export';
import { downloadBlobFile } from '../../../lib/formatters';
import { assertOperationalExercise } from '../../../lib/rebuild-protection';
import { canReadExerciseReports } from '../../../lib/rebuild-year';
import { validateAnexo24XmlXsd } from '../../../shared/sat-anexo24-zip';
import { buildSatAnexo24Xml } from '../../../shared/sat-anexo24';
import type {
  Company,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse
} from '../../../shared/types';
import { buildPapelFiscalCsvRows } from './deliverableCsvExport';
import { buildCsvContent } from './deliverableCsvNifHelpers';

export interface DossierClosingZipParams {
  company: Company;
  year: number;
  period: number;
  reportsData: FinancialStatementsResponse;
  fiscalData?: FiscalWorkpaperResponse | null;
  includeDia17?: boolean;
}

export interface DossierClosingZipResult {
  bytes: Uint8Array;
  fileName: string;
  entryNames: string[];
}

function validateSource({ company,year,period,reportsData,fiscalData,includeDia17 = true }:
  DossierClosingZipParams | ExportDeliverablesXlsxParams) {
  if (!reportsData || reportsData.simulation || reportsData.company.id !== company.id ||
      reportsData.ejercicio !== year || reportsData.periodo !== period ||
      (includeDia17 && fiscalData && (fiscalData.company.id !== company.id ||
        fiscalData.ejercicio !== year || fiscalData.periodo !== Math.min(period,12)))) {
    throw Error('Verifica la empresa, el periodo y el diario operativo antes de generar el dossier.');
  }
}

/** Exporta en 1 clic el libro Excel multi-hoja del Dossier (Resumen/Ratios, Balanza, Resultados, Balance, Día 17). */
export async function exportDossierExcelWorkbook(
  params: ExportDeliverablesXlsxParams, current: () => boolean = () => true
): Promise<boolean> {
  validateSource(params);
  if (canReadExerciseReports()) await assertOperationalExercise(params.company.id,params.year);
  if (!current()) return false;
  return exportDeliverablesXlsx({
    includeCoverRatios: true,
    includeBalanza: true,
    includeResultados: true,
    includeBalance: true,
    includeDia17: true,
    includeNifAging: true,
    ...params
  });
}

/** Construye en memoria el ZIP unificado de cierre (CSVs contables/fiscales + XMLs Anexo 24 CT y BN). */
export function buildDossierClosingZipBytes({
  company,
  year,
  period,
  reportsData,
  fiscalData,
  includeDia17 = true
}: DossierClosingZipParams): DossierClosingZipResult {
  validateSource({company,year,period,reportsData,fiscalData,includeDia17});
  if (reportsData.businessSegmentId) {
    throw new Error('Selecciona toda la empresa para descargar la carpeta de cierre con Anexo 24.');
  }
  if (includeDia17 && !fiscalData) throw new Error('No se pudo cargar Día 17. Reintenta la descarga.');
  const safeRfc = company.rfc.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'SINRFC';
  const periodStr = String(period).padStart(2, '0');
  const fileName = `Dossier_Cierre_${safeRfc}_${year}_P${periodStr}.zip`;
  const files: Record<string, Uint8Array> = {};

  files['01_Balanza_Comprobacion.csv'] = strToU8(
    buildCsvContent(
      ['Código Cuenta', 'Nombre', 'Agrupador SAT', 'Naturaleza', 'Saldo Inicial', 'Cargos', 'Abonos', 'Saldo Final'],
      reportsData.trialBalance.map((r) => [
        r.code,
        r.name,
        r.satGroupCode,
        r.nature,
        r.initialBalanceComputed,
        r.periodCharges,
        r.periodCredits,
        r.finalBalance
      ])
    )
  );

  const er = reportsData.incomeStatement;
  files['02_Estado_Resultados.csv'] = strToU8(
    buildCsvContent(
      ['Rubro', 'Código', 'Cuenta', 'Saldo Acumulado'],
      [
        ...er.ingresos.map((a) => ['Ingresos', a.code, a.name, a.finalBalance]),
        ...er.costos.map((a) => ['Costos', a.code, a.name, a.finalBalance]),
        ...er.gastos.map((a) => ['Gastos', a.code, a.name, a.finalBalance]),
        ...(er.rifProductos ?? []).map((a) => ['Productos financieros', a.code, a.name, a.finalBalance]),
        ...(er.rifGastos ?? []).map((a) => ['Gastos financieros', a.code, a.name, a.finalBalance]),
        ...(er.isrEjercicio ?? []).map((a) => ['ISR del ejercicio', a.code, a.name, a.finalBalance]),
        ['Resumen', '', 'Utilidad / Pérdida Neta', er.utilidadNeta]
      ]
    )
  );

  const bs = reportsData.balanceSheet;
  files['03_Balance_General.csv'] = strToU8(
    buildCsvContent(
      ['Rubro', 'Código', 'Cuenta', 'Saldo'],
      [
        ...bs.activos.map((a) => ['Activo', a.code, a.name, a.finalBalance]),
        ...bs.pasivos.map((a) => ['Pasivo', a.code, a.name, a.finalBalance]),
        ...bs.capital.map((a) => ['Capital', a.code, a.name, a.finalBalance]),
        ['Capital', '', 'Resultado del Ejercicio', bs.utilidadEjercicio],
        ['Totales', '', 'Total Activo', bs.totalActivo],
        ['Totales', '', 'Total Pasivo + Capital + Resultado', bs.totalPasivo + bs.totalCapitalBase + bs.utilidadEjercicio]
      ]
    )
  );

  if (includeDia17 && fiscalData) {
    files['04_Papel_Dia_17.csv'] = strToU8(
      buildCsvContent(['Concepto Fiscal', 'Importe / Detalle'], buildPapelFiscalCsvRows(company, fiscalData))
    );
  }

  const ctRes = buildSatAnexo24Xml(company, year, period, 'catalogo', reportsData.trialBalance);
  const bnRes = buildSatAnexo24Xml(company, year, period, 'balanza', reportsData.trialBalance, [], { tipoEnvio: 'N' });
  const errors = [
    ...validateAnexo24XmlXsd('catalogo', ctRes.xml).errors,
    ...validateAnexo24XmlXsd('balanza', bnRes.xml, { tipoEnvio: 'N' }).errors
  ];
  if (errors.length) throw new Error(`Anexo 24: ${errors.join(' ')}`);
  files[ctRes.filename] = strToU8(ctRes.xml);
  files[bnRes.filename] = strToU8(bnRes.xml);

  const bytes = zipSync(files, { level: 6 });
  return { bytes, fileName, entryNames: Object.keys(files) };
}

/** Descarga en 1 clic la Carpeta de Cierre (.zip) con CSVs + XMLs Anexo 24 (CT y BN). */
export async function downloadDossierClosingZip(
  params: DossierClosingZipParams, current: () => boolean = () => true
): Promise<string | undefined> {
  if (canReadExerciseReports()) await assertOperationalExercise(params.company.id,params.year);
  if (!current()) return;
  const { bytes, fileName } = buildDossierClosingZipBytes(params);
  downloadBlobFile(fileName, bytes as BlobPart, 'application/zip');
  return fileName;
}
