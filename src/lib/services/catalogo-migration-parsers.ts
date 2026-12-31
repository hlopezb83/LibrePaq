import type { CatalogoCsvSkippedRow, ParsedCatalogoCsvRow } from './catalogo-csv.service';
import { normalizeMigrationAccountCode, isValidMigrationAccountCode, resolveContpaqiTypeAndNature, inferLevelFromCode, inferParentCodeFromSet } from './catalogo-migration-codes';
export {
  normalizeMigrationAccountCode,
  isValidMigrationAccountCode,
  inferTypeFromCode,
  inferNatureFromType,
  inferLevelFromCode,
  inferParentCodeFromSet
} from './catalogo-migration-codes';
import { parseContpaqiSpaceLine } from './catalogo-contpaqi-line';

export { parseAnexo24XmlCatalogOrBalanza } from './catalogo-anexo24-xml-parser';

export type CatalogoFileFormat =
  | 'CSV'
  | 'CONTPAQI_TXT'
  | 'ANEXO24_CT_XML'
  | 'ANEXO24_BN_XML';

export interface BalanzaValidationSummary {
  totalDeudor: number;
  totalAcreedor: number;
  totalDebe: number;
  totalHaber: number;
  isBalanced: boolean;
  difference: number;
  anio?: string;
  mes?: string;
  balanceField?: 'SaldoIni' | 'SaldoFin';
}

export interface CatalogoMigrationParseResult {
  format: CatalogoFileFormat;
  rows: ParsedCatalogoCsvRow[];
  skipped: CatalogoCsvSkippedRow[];
  balanzaValidation?: BalanzaValidationSummary;
  fechaInicioOperaciones?: string;
}

export function isContpaqiCatalogTxt(text: string): boolean {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.some((l) => /^C(?:\t|\|| +)[A-Za-z0-9-]{3,}/i.test(l));
}

export function completeCatalogHierarchy(tempRows: ParsedCatalogoCsvRow[]) {
  const knownCodes = new Set(tempRows.map((r) => r.code));
  const withParents = tempRows.map((r) => ({
    ...r,
    parentCode: r.parentCode !== undefined ? r.parentCode : inferParentCodeFromSet(r.code, knownCodes)
  }));
  const parentSet = new Set(withParents.map((r) => r.parentCode).filter((p): p is string => Boolean(p)));
  return withParents.map((r) => {
    const level = r.level ?? 1;
    return {
      ...r,
      isAffectable: r.isAffectable ?? (level >= 3 || (level === 2 && !parentSet.has(r.code)))
    };
  });
}

export function parseContpaqiTxtCatalog(text: string): CatalogoMigrationParseResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const tempRows: ParsedCatalogoCsvRow[] = [];
  const skipped: CatalogoCsvSkippedRow[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx]?.trim() ?? '';
    if (!rawLine || !/^C(?:\t|\|| +)/i.test(rawLine)) continue;

    const delimiter = rawLine.includes('\t') ? '\t' : rawLine.includes('|') ? '|' : null;
    let rawCode: string;
    let rawName: string;
    let rawParent = '';
    let rawSat: string;
    let rawTypeOrNat: string;
    let rawBal: string;

    if (delimiter) {
      const cols = rawLine.split(delimiter).map((c) => c.trim());
      rawCode = normalizeMigrationAccountCode(cols[1] ?? '');
      rawName = cols[2] ?? '';
      const c3 = cols[3] ?? '';
      const c4 = cols[4] ?? '';
      const c5 = cols[5] ?? '';
      const c6 = cols[6] ?? '';
      const isOfficialContpaqiLayout =
        cols.length >= 8 ||
        (cols.length >= 6 &&
          !/^\d{3}\.\d{2}/.test(c3) &&
          !isValidMigrationAccountCode(normalizeMigrationAccountCode(c3)) &&
          /^(?:[A-L]|A[AD]|P[AD]|C[AD]|I[AD]|E[AD]|G[AD]|O[AD])$/i.test(c5));

      if (isOfficialContpaqiLayout) {
        rawParent = normalizeMigrationAccountCode(c4);
        rawTypeOrNat = c5;
        rawSat = cols.slice(6).find((c) => /^\d{3}\.\d{2}(?:\.\d+)?$/.test(c)) ?? '';
        rawBal = cols.slice(13).find((c) => /^-?\$?[\d,]+\.\d+$/.test(c)) ?? '';
      } else if (/^\d{3}\.\d{2}/.test(c3)) {
        rawSat = c3;
        rawTypeOrNat = c4;
        rawBal = c5;
      } else {
        rawParent = normalizeMigrationAccountCode(c3);
        rawTypeOrNat = c4;
        const c5IsSat = /^\d{3}\.\d{2}/.test(c5);
        const c6IsSat = !c5IsSat && /^\d{3}\.\d{2}/.test(c6);
        rawSat = c5IsSat ? c5 : c6IsSat ? c6 : '';
        rawBal = c5IsSat ? c6 : c6IsSat ? '' : c5 || c6;
      }
    } else {
      ({ rawCode, rawName, rawParent, rawSat, rawTypeOrNat, rawBal } = parseContpaqiSpaceLine(rawLine));
    }

    if (!isValidMigrationAccountCode(rawCode)) {
      skipped.push({ lineNumber: idx + 1, rawLine, reason: `Código CONTPAQi inválido "${rawCode}"` });
      continue;
    }
    if (!rawName) {
      skipped.push({ lineNumber: idx + 1, rawLine, reason: `Falta el nombre de la cuenta ${rawCode}` });
      continue;
    }

    const { type, nature } = resolveContpaqiTypeAndNature(rawCode, rawTypeOrNat, rawSat || undefined);
    const level = inferLevelFromCode(rawCode);
    const parsedBal = Number(rawBal.replace(/[$,\s]/g, ''));

    tempRows.push({
      code: rawCode,
      name: rawName,
      parentCode:
        rawParent && rawParent !== rawCode && isValidMigrationAccountCode(rawParent) ? rawParent : undefined,
      satGroupCode: rawSat || undefined,
      type,
      nature,
      level,
      initialBalance: Number.isFinite(parsedBal) ? parsedBal : 0
    });
  }

  return { format: 'CONTPAQI_TXT', rows: completeCatalogHierarchy(tempRows), skipped };
}
