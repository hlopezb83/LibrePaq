import { splitCsvLine } from '../../shared/csv-bank-parser';
import type { AccountNature, AccountType } from '../../shared/types';
import { inferLevelFromCode, inferParentCodeFromSet, isValidMigrationAccountCode, normalizeMigrationAccountCode, type BalanzaValidationSummary, type CatalogoFileFormat } from './catalogo-migration-parsers';

export interface ParsedCatalogoCsvRow {
  code: string;
  name: string;
  parentCode?: string | null;
  satGroupCode?: string;
  type?: AccountType;
  nature?: AccountNature;
  level?: number;
  isAffectable?: boolean;
  initialBalance?: number;
  currency?: 'MXN' | 'USD';
}

export interface CatalogoCsvSkippedRow {
  lineNumber: number;
  rawLine: string;
  reason: string;
}

export interface CatalogoCsvImportPreview {
  fileName: string;
  fileFormat?: CatalogoFileFormat;
  balanzaValidation?: BalanzaValidationSummary;
  fechaInicioOperaciones?: string;
  toCreate: ParsedCatalogoCsvRow[];
  toUpdate: ParsedCatalogoCsvRow[];
  skipped: CatalogoCsvSkippedRow[];
  allValidRows: ParsedCatalogoCsvRow[];
}

const VALID_TYPES = new Set<AccountType>(['ACTIVO', 'PASIVO', 'CAPITAL', 'INGRESOS', 'COSTOS', 'GASTOS', 'ORDEN']);

export const isValidAccountMask = isValidMigrationAccountCode;

function parseBoolColumn(raw: string | undefined): boolean | undefined {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return undefined;
  if (['sí', 'si', 's', 'true', '1', 'yes', 'y'].includes(val)) return true;
  if (['no', 'n', 'false', '0'].includes(val)) return false;
  return undefined;
}

function detectCatalogoCsvDelimiter(sampleLine: string): ',' | ';' {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ';') semicolons += 1;
      else if (ch === ',') commas += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

export function parseCatalogoCsvWithReport(text: string): {
  rows: ParsedCatalogoCsvRow[];
  skipped: CatalogoCsvSkippedRow[];
} {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rawLines = cleanText.split(/\r?\n/);
  const indexedLines = rawLines
    .map((l, idx) => ({ text: l.trim(), lineNumber: idx + 1 }))
    .filter((entry) => Boolean(entry.text));
  if (indexedLines.length === 0) return { rows: [], skipped: [] };

  const delimiter = detectCatalogoCsvDelimiter(indexedLines[0]!.text);
  const firstCols = splitCsvLine(indexedLines[0]!.text, delimiter).map((c) => c.trim().toLowerCase());
  const hasHeader =
    firstCols[0]?.includes('código') ||
    firstCols[0]?.includes('codigo') ||
    firstCols[0]?.includes('cuenta');
  const startIdx = hasHeader ? 1 : 0;

  const findCol = (patterns: string[], fallbackIdx: number) => {
    if (!hasHeader) return fallbackIdx;
    for (const p of patterns) {
      const exactIdx = firstCols.findIndex((h) => h === p);
      if (exactIdx >= 0) return exactIdx;
      const partialIdx = firstCols.findIndex((h) => h.includes(p));
      if (partialIdx >= 0) return partialIdx;
    }
    return fallbackIdx;
  };

  const colCode = findCol(['código cuenta', 'codigo cuenta', 'codigo', 'cuenta'], 0);
  const colName = findCol(['nombre'], 1);
  const colSat = findCol(['agrupador', 'sat'], 2);
  const colType = findCol(['rubro', 'tipo'], 3);
  const colNature = findCol(['naturaleza'], 4);
  const colLevel = findCol(['nivel'], 5);
  const colAffectable = findCol(['afectable'], 6);
  const colBalance = findCol(['saldo apertura enero', 'apertura enero', 'saldo inicial', 'inicial'], 7);
  const colParent = hasHeader
    ? firstCols.findIndex((h) => h.includes('padre') || h.includes('parent'))
    : 11;
  const colCurrency = hasHeader
    ? firstCols.findIndex((h) => h.includes('moneda') || h.includes('currency') || h.includes('divisa'))
    : -1;

  const tempRows: ParsedCatalogoCsvRow[] = [];
  const skipped: CatalogoCsvSkippedRow[] = [];
  for (let i = startIdx; i < indexedLines.length; i += 1) {
    const { text: rawLine, lineNumber } = indexedLines[i]!;
    const cols = splitCsvLine(rawLine, delimiter);
    const rawCode = normalizeMigrationAccountCode(cols[colCode] ?? '');
    const rawName = (cols[colName] ?? '').trim();
    if (!isValidAccountMask(rawCode)) {
      skipped.push({
        lineNumber,
        rawLine,
        reason: `Código inválido "${cols[colCode] ?? ''}" (usa formato jerárquico ej. 601-01-001)`
      });
      continue;
    }
    if (!rawName) {
      skipped.push({
        lineNumber,
        rawLine,
        reason: `Falta el nombre de la cuenta para el código ${rawCode}`
      });
      continue;
    }

    const rawType = (cols[colType] ?? '').trim().toUpperCase() as AccountType;
    const parsedType = VALID_TYPES.has(rawType) ? rawType : undefined;
    const rawNature = (cols[colNature] ?? '').trim().toUpperCase();
    const parsedNature: AccountNature | undefined =
      rawNature === 'ACREEDORA' || rawNature === 'ACREEDOR' || rawNature === 'A'
        ? 'ACREEDORA'
        : rawNature === 'DEUDORA' || rawNature === 'DEUDOR' || rawNature === 'D'
          ? 'DEUDORA'
          : undefined;

    const parsedLevelNum = Number((cols[colLevel] ?? '').trim());
    const level =
      Number.isInteger(parsedLevelNum) && parsedLevelNum >= 1 && parsedLevelNum <= 5
        ? parsedLevelNum
        : inferLevelFromCode(rawCode);

    const parsedAff = parseBoolColumn(cols[colAffectable]);

    const rawBalText = (cols[colBalance] ?? '').trim();
    const isParenNeg = /^\(.*\)$/.test(rawBalText);
    const cleanedBalText = rawBalText.replace(/[$,()\s]/g, '');
    const parsedBal = cleanedBalText ? Number(cleanedBalText) : 0;
    const rawBalVal = Number.isFinite(parsedBal) ? (isParenNeg ? -Math.abs(parsedBal) : parsedBal) : 0;
    const rawParent = colParent >= 0 ? normalizeMigrationAccountCode(cols[colParent] ?? '') : '';
    const rawCurr = colCurrency >= 0 ? (cols[colCurrency] ?? '').trim().toUpperCase() : '';
    const parsedCurrency: 'MXN' | 'USD' | undefined =
      rawCurr === 'USD' || rawCurr === 'DLLS' || rawCurr === 'DOLARES' || rawCurr === 'DÓLARES'
        ? 'USD'
        : rawCurr === 'MXN' || rawCurr === 'MN' || rawCurr === 'PESOS'
          ? 'MXN'
          : undefined;

    tempRows.push({
      code: rawCode,
      name: rawName,
      parentCode: rawParent && rawParent !== rawCode ? rawParent : undefined,
      satGroupCode: (cols[colSat] ?? '').trim() || undefined,
      type: parsedType,
      nature: parsedNature,
      level,
      ...(parsedAff !== undefined ? { isAffectable: parsedAff } : {}),
      initialBalance: Number.isFinite(rawBalVal) ? rawBalVal : 0,
      ...(parsedCurrency ? { currency: parsedCurrency } : {})
    });
  }

  const knownCodes = new Set(tempRows.map((r) => r.code));
  const withParents = tempRows.map((r) => ({
    ...r,
    parentCode: r.parentCode !== undefined ? r.parentCode : inferParentCodeFromSet(r.code, knownCodes)
  }));
  const parentSet = new Set(withParents.map((r) => r.parentCode).filter((p): p is string => Boolean(p)));
  const rows = withParents.map((r) => ({
    ...r,
    isAffectable:
      r.isAffectable !== undefined
        ? r.isAffectable
        : (r.level ?? 1) >= 3 || ((r.level ?? 1) === 2 && !parentSet.has(r.code))
  }));
  return { rows, skipped };
}
