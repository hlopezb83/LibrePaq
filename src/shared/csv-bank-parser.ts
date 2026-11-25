import { SAFETY_BOUNDS } from './sat-constants';

const MONTH_MAP: Readonly<Record<string, number>> = {
  ene: 1, jan: 1,
  feb: 2,
  mar: 3,
  abr: 4, apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  ago: 8, aug: 8,
  sep: 9, set: 9,
  oct: 10,
  nov: 11,
  dic: 12, dec: 12
};

function toValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseBankCsvDate(raw: string | undefined, fallbackDate: string): string {
  const clean = (raw ?? '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return fallbackDate;
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(clean);
  if (isoMatch) {
    const parsed = toValidIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (parsed) return parsed;
  }
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})(?:\s.*)?$/.exec(clean);
  if (dmyMatch) {
    const rawYear = dmyMatch[3] ?? '';
    const parsed = toValidIsoDate(rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear), Number(dmyMatch[2]), Number(dmyMatch[1]));
    if (parsed) return parsed;
  }
  const dMonYMatch = /^(\d{1,2})[-/\s]([a-zA-Z]{3,})[-/\s](\d{2}|\d{4})(?:\s.*)?$/.exec(clean);
  if (dMonYMatch) {
    const month = MONTH_MAP[(dMonYMatch[2] ?? '').slice(0, 3).toLowerCase()];
    const rawYear = dMonYMatch[3] ?? '';
    if (month) {
      const parsed = toValidIsoDate(rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear), month, Number(dMonYMatch[1]));
      if (parsed) return parsed;
    }
  }
  return fallbackDate;
}

/**
 * Decodifica bytes de archivos bancarios (.csv / .txt) en UTF-8 con respaldo Windows-1252.
 */
export function decodeBankCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export type BankCsvDelimiter = ',' | ';' | '\t' | '|';

/**
 * Divide una fila CSV respetando campos entrecomillados RFC-4180 (ej. `"SPEI, S.A.", "$1,250.00"`).
 * NASA Power of 10 - Regla 2 (H-07, H-10): Bucle acotado por longitud máxima de línea.
 */
export function splitCsvLine(line: string, delimiter: BankCsvDelimiter = ','): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  const maxLen = Math.min(line.length, SAFETY_BOUNDS.MAX_CSV_LINE_LENGTH);

  for (let i = 0; i < maxLen; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectCsvDelimiter(sampleLine: string): BankCsvDelimiter {
  let commas = 0; let semicolons = 0; let tabs = 0; let pipes = 0; let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
      else if (ch === '\t') tabs += 1;
      else if (ch === '|') pipes += 1;
    }
  }
  if (pipes >= tabs && pipes >= commas && pipes >= semicolons && pipes > 0) return '|';
  if (tabs >= commas && tabs >= semicolons && tabs > 0) return '\t';
  return semicolons > commas ? ';' : ',';
}

export interface ParsedBankStatementRow {
  fecha: string;
  referencia: string;
  descripcion: string;
  cargoBanco: number;
  abonoBanco: number;
}

function parseCleanMoney(val: string | undefined): number {
  if (!val) return 0;
  let clean = val.replace(/(?:usd|eur|mxn)/gi, '').replace(/[$,\s]/g, '');
  if (!clean || clean === '-') return 0;
  const isParensNegative = /^\(.*\)$/.test(clean);
  if (isParensNegative) clean = clean.slice(1, -1);
  const isTrailingNegative = clean.endsWith('-') && clean.length > 1;
  if (isTrailingNegative) clean = clean.slice(0, -1);
  if (!clean || clean === '-') return 0;
  const num = Number(clean);
  if (!Number.isFinite(num)) return 0;
  const isNegative = isParensNegative || isTrailingNegative || num < 0;
  const signed = isNegative ? -Math.abs(num) : Math.abs(num);
  return Number(signed.toFixed(2));
}

function normalizeHeaderToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .trim();
}

interface BankCsvColumnMap {
  fechaIdx: number;
  refIdx: number;
  descIdx: number;
  cargoIdx: number;
  abonoIdx: number;
  montoIdx: number;
  tipoIdx: number;
}

function parseCargoAbonoFlag(raw: string | undefined): 'CARGO' | 'ABONO' | null {
  const norm = (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z+-]/g, '');
  if (!norm) return null;
  if (norm === 'C' || norm === 'CARGO' || norm === 'D' || norm === 'DEBITO' || norm === 'DR' || norm === 'RETIRO' || norm === 'EGRESO' || norm === '-') {
    return 'CARGO';
  }
  if (norm === 'A' || norm === 'ABONO' || norm === 'CR' || norm === 'CREDITO' || norm === 'DEPOSITO' || norm === 'INGRESO' || norm === '+') {
    return 'ABONO';
  }
  return null;
}

function buildHeaderColumnMap(headerCols: string[]): BankCsvColumnMap | null {
  if (headerCols.length < 3) return null;
  const norm = headerCols.map(normalizeHeaderToken);
  const findIdx = (re: RegExp, skip?: ReadonlySet<number>) =>
    norm.findIndex((h, idx) => !skip?.has(idx) && re.test(h));
  const fechaIdx = findIdx(/\b(fecha|date|fec)\b/);
  const montoIdx = findIdx(/\b(monto|importe|cantidad|valor)\b/);
  const tipoIdx = norm.findIndex(
    (h, idx) =>
      idx !== fechaIdx &&
      idx !== montoIdx &&
      (h === 'c a' ||
        h === 'ca' ||
        h === 'd c' ||
        h === 'dc' ||
        /\b(tipo|naturaleza|signo|indicador|dr cr|cargo abono|abono cargo|debito credito|credito debito)\b/.test(h))
  );
  const skipCore = new Set([fechaIdx, montoIdx, tipoIdx].filter((i) => i >= 0));
  const refIdx = findIdx(/\b(ref|referencia|folio|docto|documento|clave|autorizacion|cheque|operacion)\b/, skipCore);
  const descIdx = findIdx(/\b(concepto|descripcion|detalle|movimiento|leyenda|narrativa)\b/, skipCore);
  const skipAll = new Set([...skipCore, refIdx, descIdx].filter((i) => i >= 0));
  const cargoIdx = findIdx(/\b(cargo|cargos|retiro|retiros|debito|egreso|salida)\b/, skipAll);
  const abonoIdx = findIdx(/\b(abono|abonos|deposito|depositos|credito|ingreso|entrada)\b/, skipAll);

  const hasAmountOrDesc = cargoIdx >= 0 || abonoIdx >= 0 || montoIdx >= 0 || descIdx >= 0;
  if (fechaIdx < 0 || !hasAmountOrDesc) return null;

  return { fechaIdx, refIdx, descIdx: descIdx >= 0 ? descIdx : refIdx, cargoIdx, abonoIdx, montoIdx, tipoIdx };
}

function buildIndicatorOrSignedRow(
  fecha: string,
  referencia: string,
  descripcion: string,
  rawAmount: number,
  indicatorRaw?: string
): ParsedBankStatementRow | null {
  if (rawAmount === 0) return null;
  const flag = parseCargoAbonoFlag(indicatorRaw);
  if (flag === 'CARGO') {
    return { fecha, referencia, descripcion, cargoBanco: Math.abs(rawAmount), abonoBanco: 0 };
  }
  if (flag === 'ABONO') {
    return { fecha, referencia, descripcion, cargoBanco: 0, abonoBanco: Math.abs(rawAmount) };
  }
  return buildSignedAmountRow(fecha, referencia, descripcion, rawAmount);
}

function buildSignedAmountRow(
  fecha: string,
  referencia: string,
  descripcion: string,
  rawAmount: number
): ParsedBankStatementRow | null {
  if (rawAmount === 0) return null;
  return {
    fecha,
    referencia,
    descripcion,
    cargoBanco: rawAmount < 0 ? Math.abs(rawAmount) : 0,
    abonoBanco: rawAmount > 0 ? rawAmount : 0
  };
}

/**
 * H-10 (Power of 10 Regla 2):
 * Parsea un estado de cuenta bancario CSV/TXT respetando comillas RFC-4180, punto y coma, tab o pipe,
 * signos negativos `(1,250.00)`, columna importe + `C`/`A` y encabezados bancarios mexicanos.
 */
export function parseBankStatementCsv(
  csvText: string,
  _fallbackDate: string,
  maxRows: number = SAFETY_BOUNDS.MAX_CSV_ROWS
): ParsedBankStatementRow[] {
  const rawLines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return [];

  const scanLimit = Math.min(rawLines.length, 25);
  let delimiter: BankCsvDelimiter = detectCsvDelimiter(rawLines[0] ?? '');
  let colMap: BankCsvColumnMap | null = null;
  let startIdx = 0;

  for (let idx = 0; idx < scanLimit; idx += 1) {
    const line = rawLines[idx]!;
    const candDelim = detectCsvDelimiter(line);
    const cols = splitCsvLine(line, candDelim);
    const candMap = buildHeaderColumnMap(cols);
    if (candMap) {
      delimiter = candDelim;
      colMap = candMap;
      startIdx = idx + 1;
      break;
    }
  }

  if (!colMap) {
    for (let idx = 0; idx < scanLimit; idx += 1) {
      const line = rawLines[idx]!;
      const candDelim = detectCsvDelimiter(line);
      const cols = splitCsvLine(line, candDelim);
      if (cols.length >= 3 && parseBankCsvDate(cols[0], '') !== '') {
        delimiter = candDelim;
        startIdx = idx;
        break;
      }
    }
  }

  const upperBound = Math.min(rawLines.length, startIdx + maxRows);
  const parsed: ParsedBankStatementRow[] = [];

  for (let i = startIdx; i < upperBound; i += 1) {
    const row = rawLines[i];
    if (!row) continue;
    const cols = splitCsvLine(row, delimiter);
    if (cols.length < 3) continue;

    if (colMap) {
      const fecha = parseBankCsvDate(cols[colMap.fechaIdx], '');
      if (!fecha) continue;
      const descripcion = (colMap.descIdx >= 0 ? cols[colMap.descIdx] : '') || `Movimiento importado CSV #${i}`;
      const referencia = (colMap.refIdx >= 0 ? cols[colMap.refIdx] : '') || `CSV-${100 + i}`;

      if (colMap.cargoIdx >= 0 || colMap.abonoIdx >= 0) {
        const cargoBanco = colMap.cargoIdx >= 0 ? Math.abs(parseCleanMoney(cols[colMap.cargoIdx])) : 0;
        const abonoBanco = colMap.abonoIdx >= 0 ? Math.abs(parseCleanMoney(cols[colMap.abonoIdx])) : 0;
        if (cargoBanco > 0 || abonoBanco > 0) {
          parsed.push({ fecha, referencia, descripcion, cargoBanco, abonoBanco });
        }
      } else if (colMap.montoIdx >= 0) {
        const ind = colMap.tipoIdx >= 0 ? cols[colMap.tipoIdx] : undefined;
        const item = buildIndicatorOrSignedRow(fecha, referencia, descripcion, parseCleanMoney(cols[colMap.montoIdx]), ind);
        if (item) parsed.push(item);
      }
      continue;
    }

    const fecha = parseBankCsvDate(cols[0], '');
    if (!fecha) continue;
    const lastFlag = parseCargoAbonoFlag(cols[cols.length - 1]);
    if (cols.length >= 5 && lastFlag) {
      const item = buildIndicatorOrSignedRow(
        fecha,
        cols[1] || `CSV-${100 + i}`,
        cols[2] || `Movimiento importado CSV #${i}`,
        parseCleanMoney(cols[3]),
        cols[cols.length - 1]
      );
      if (item) parsed.push(item);
    } else if (cols.length >= 5) {
      const cargoBanco = Math.abs(parseCleanMoney(cols[3]));
      const abonoBanco = Math.abs(parseCleanMoney(cols[4]));
      if (cargoBanco > 0 || abonoBanco > 0) {
        parsed.push({
          fecha,
          referencia: cols[1] || `CSV-${100 + i}`,
          descripcion: cols[2] || `Movimiento importado CSV #${i}`,
          cargoBanco,
          abonoBanco
        });
      }
    } else if (cols.length === 4 && lastFlag) {
      const item = buildIndicatorOrSignedRow(fecha, `CSV-${100 + i}`, cols[1] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[2]), cols[3]);
      if (item) parsed.push(item);
    } else if (cols.length === 4) {
      const item = buildSignedAmountRow(fecha, cols[1] || `CSV-${100 + i}`, cols[2] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[3]));
      if (item) parsed.push(item);
    } else {
      const item = buildSignedAmountRow(fecha, `CSV-${100 + i}`, cols[1] || `Movimiento importado CSV #${i}`, parseCleanMoney(cols[2]));
      if (item) parsed.push(item);
    }
  }

  return parsed;
}
