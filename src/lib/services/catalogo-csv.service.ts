import type { QueryClient } from '@tanstack/react-query';
import type { AccountWithBalance } from '../../shared/types';
import { confirmImportCatalogoRows, downloadCatalogoTemplateCsv, exportCatalogoCsv } from './catalogo-csv-export';
import { isContpaqiCatalogTxt, parseAnexo24XmlCatalogOrBalanza, parseContpaqiTxtCatalog, type BalanzaValidationSummary, type CatalogoFileFormat } from './catalogo-migration-parsers';
import { type ParsedCatalogoCsvRow, type CatalogoCsvSkippedRow, type CatalogoCsvImportPreview, parseCatalogoCsvWithReport } from './catalogo-csv-lector';
export { type ParsedCatalogoCsvRow, type CatalogoCsvSkippedRow, type CatalogoCsvImportPreview, isValidAccountMask, parseCatalogoCsvWithReport } from './catalogo-csv-lector';

export { confirmImportCatalogoRows, downloadCatalogoTemplateCsv, exportCatalogoCsv };

export function parseCatalogoCsvText(text: string): ParsedCatalogoCsvRow[] {
  const clean = text.replace(/^\uFEFF/, '').trimStart();
  if (clean.startsWith('<')) {
    return parseAnexo24XmlCatalogOrBalanza(clean).rows;
  }
  if (isContpaqiCatalogTxt(clean)) {
    return parseContpaqiTxtCatalog(clean).rows;
  }
  return parseCatalogoCsvWithReport(text).rows;
}

export function buildCatalogoImportPreview(
  fileName: string,
  text: string,
  existingAccounts: AccountWithBalance[],
  options?: { bnBalanceField?: 'SaldoIni' | 'SaldoFin'; replaceBaseCatalog?: boolean }
): CatalogoCsvImportPreview {
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  const isXml = fileName.toLowerCase().endsWith('.xml') || trimmed.startsWith('<');
  let fileFormat: CatalogoFileFormat = 'CSV';
  let rows: ParsedCatalogoCsvRow[];
  let skipped: CatalogoCsvSkippedRow[];
  let balanzaValidation: BalanzaValidationSummary | undefined;
  let fechaInicioOperaciones: string | undefined;

  if (isXml) {
    const parsedXml = parseAnexo24XmlCatalogOrBalanza(trimmed, existingAccounts, {
      bnBalanceField: options?.bnBalanceField
    });
    fileFormat = parsedXml.format;
    rows = parsedXml.rows;
    skipped = parsedXml.skipped;
    balanzaValidation = parsedXml.balanzaValidation;
    fechaInicioOperaciones = parsedXml.fechaInicioOperaciones;
  } else if (isContpaqiCatalogTxt(trimmed)) {
    const parsedTxt = parseContpaqiTxtCatalog(trimmed);
    fileFormat = parsedTxt.format;
    rows = parsedTxt.rows;
    skipped = parsedTxt.skipped;
  } else {
    const parsedCsv = parseCatalogoCsvWithReport(text);
    rows = parsedCsv.rows;
    skipped = parsedCsv.skipped;
  }

  const existingCodes = options?.replaceBaseCatalog
    ? new Set<string>()
    : new Set(existingAccounts.map((a) => a.code));
  const toCreate: ParsedCatalogoCsvRow[] = [];
  const toUpdate: ParsedCatalogoCsvRow[] = [];
  for (const row of rows) {
    if (existingCodes.has(row.code)) {
      toUpdate.push(row);
    } else {
      toCreate.push(row);
    }
  }
  return {
    fileName,
    fileFormat,
    balanzaValidation,
    fechaInicioOperaciones,
    toCreate,
    toUpdate,
    skipped,
    allValidRows: rows
  };
}

export async function importCatalogoCsvFile(
  file: File,
  companyId: string,
  queryClient: QueryClient,
  toast?: { success: (title: string, desc?: string) => void; error: (title: string, desc?: string) => void }
): Promise<{ importedCount: number; updatedCount: number; replacedBaseCatalog: boolean; empty: boolean }> {
  const parsedRows = parseCatalogoCsvText(await file.text());
  return confirmImportCatalogoRows(parsedRows, companyId, queryClient, toast);
}
