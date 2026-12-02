import { parseBankCsvDate, splitCsvLine, type BankCsvDelimiter } from './csv-bank-parser';

export type BankCsvPresetId = 'AUTO' | 'BBVA' | 'BANAMEX' | 'SANTANDER' | 'BANORTE';

export interface BankCsvPreset {
  id: BankCsvPresetId;
  label: string;
}

export const BANK_CSV_PRESETS: ReadonlyArray<BankCsvPreset> = [
  { id: 'AUTO', label: 'Auto' },
  { id: 'BBVA', label: 'BBVA' },
  { id: 'BANAMEX', label: 'Banamex' },
  { id: 'SANTANDER', label: 'Santander' },
  { id: 'BANORTE', label: 'Banorte' }
];

export type BankCsvAmountMode = 'SPLIT' | 'SIGNED';

export interface BankCsvColumnMapping {
  preset: BankCsvPresetId;
  fechaCol: number;
  descripcionCol: number;
  referenciaCol: number;
  amountMode: BankCsvAmountMode;
  cargoCol: number;
  abonoCol: number;
  montoCol: number;
}

export interface ParsedRawBankCsv {
  headers: string[];
  rows: string[][];
  delimiter: BankCsvDelimiter;
}

export interface NormalizedBankCsvRow {
  fecha: string;
  descripcion: string;
  referencia: string;
  cargo: number;
  abono: number;
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDelimiterFromText(sampleLine: string): BankCsvDelimiter {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < sampleLine.length; i += 1) {
    const ch = sampleLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

/**
 * Parsea texto CSV bancario en encabezados y filas crudas, manejando BOM,
 * delimitadores `,` o `;` y comas dentro de campos entrecomillados.
 */
export function parseRawBankCsv(csvText: string): ParsedRawBankCsv {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { headers: [], rows: [], delimiter: ',' };
  }

  const delimiter = detectDelimiterFromText(lines[0] ?? '');
  const headers = splitCsvLine(lines[0] ?? '', delimiter);
  const rows = lines.slice(1).map((line) => splitCsvLine(line, delimiter));
  return { headers, rows, delimiter };
}

function findHeaderIndex(normHeaders: string[], patterns: ReadonlyArray<RegExp>, excludeIdx: number[] = []): number {
  for (const rx of patterns) {
    const idx = normHeaders.findIndex((h, i) => !excludeIdx.includes(i) && rx.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseMoneyValue(raw: string | undefined): number {
  if (!raw) return 0;
  let clean = raw.trim().replace(/^["']|["']$/g, '');
  if (!clean) return 0;
  let isNegative = false;
  if (clean.startsWith('(') && clean.endsWith(')')) {
    isNegative = true;
    clean = clean.slice(1, -1);
  }
  if (clean.startsWith('-')) {
    isNegative = true;
    clean = clean.slice(1);
  } else if (clean.startsWith('+')) {
    clean = clean.slice(1);
  }
  clean = clean.replace(/[$\s]/g, '').replace(/,/g, '');
  const num = Number(clean);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100) / 100;
  return isNegative ? -Math.abs(rounded) : rounded;
}

function hasNegativeSample(rows: string[][], colIdx: number): boolean {
  if (colIdx < 0) return false;
  return rows.slice(0, 20).some((r) => parseMoneyValue(r[colIdx]) < 0);
}

const PRESET_PATTERNS: Record<
  BankCsvPresetId,
  {
    fecha: RegExp[];
    descripcion: RegExp[];
    referencia: RegExp[];
    cargo: RegExp[];
    abono: RegExp[];
    monto: RegExp[];
  }
> = {
  AUTO: {
    fecha: [/\bfecha\b/, /\bdate\b/, /\bf\.\s*oper/, /\bfecha oper/],
    descripcion: [/\bdescripcion\b/, /\bconcepto\b/, /\bdetalle\b/, /\bmovimiento\b/, /\bdescription\b/],
    referencia: [/\breferencia\b/, /\bfolio\b/, /\bclave\b/, /\bref\b/, /\bcheque\b/],
    cargo: [/\bcargo\b/, /\bretiro\b/, /\bdebito\b/, /\bdebit\b/, /\bsalida\b/],
    abono: [/\babono\b/, /\bdeposito\b/, /\bcredito\b/, /\bcredit\b/, /\bentrada\b/],
    monto: [/\bmonto\b/, /\bimporte\b/, /\bamount\b/, /\bcantidad\b/]
  },
  BBVA: {
    fecha: [/^fecha$/, /\bfecha\b/, /\bf\.\s*oper/],
    descripcion: [/\bconcepto\b/, /\bdescripcion\b/, /\bdetalle\b/],
    referencia: [/\breferencia\b/, /\bfolio\b/],
    cargo: [/\bcargo\b/, /\bretiro\b/],
    abono: [/\babono\b/, /\bdeposito\b/],
    monto: [/\bimporte\b/, /\bmonto\b/]
  },
  BANAMEX: {
    fecha: [/\bfecha\b/],
    descripcion: [/\bdescripcion\b/, /\bconcepto\b/],
    referencia: [/\bautorizacion\b/, /\breferencia\b/, /\bfolio\b/],
    cargo: [/\bretiro\b/, /\bcargo\b/],
    abono: [/\bdeposito\b/, /\babono\b/],
    monto: [/\bimporte\b/, /\bmonto\b/]
  },
  SANTANDER: {
    fecha: [/\bfecha\b/],
    descripcion: [/\bconcepto\b/, /\bdescripcion\b/],
    referencia: [/\breferencia\b/, /\bfolio\b/],
    cargo: [/\bcargo\b/, /\bretiro\b/],
    abono: [/\babono\b/, /\bdeposito\b/],
    monto: [/\bimporte\b/, /\bmonto\b/]
  },
  BANORTE: {
    fecha: [/\bfecha\b/],
    descripcion: [/\bdescripcion\b/, /\bconcepto\b/],
    referencia: [/\breferencia\b/, /\bcodigo\b/, /\bfolio\b/],
    cargo: [/\bretiro\b/, /\bcargo\b/],
    abono: [/\bdeposito\b/, /\babono\b/],
    monto: [/\bmonto\b/, /\bimporte\b/]
  }
};

/**
 * Auto-detecta las columnas del CSV bancario según encabezados y filas de muestra.
 */
export function detectBankCsvMapping(
  headers: string[],
  rows: string[][],
  preset: BankCsvPresetId = 'AUTO'
): BankCsvColumnMapping {
  const norm = headers.map(normalizeHeader);
  const p = PRESET_PATTERNS[preset];

  const fechaCol = findHeaderIndex(norm, p.fecha);
  const descripcionCol = findHeaderIndex(norm, p.descripcion, fechaCol >= 0 ? [fechaCol] : []);
  const referenciaCol = findHeaderIndex(
    norm,
    p.referencia,
    [fechaCol, descripcionCol].filter((i) => i >= 0)
  );
  const cargoCol = findHeaderIndex(norm, p.cargo);
  const abonoCol = findHeaderIndex(norm, p.abono, cargoCol >= 0 ? [cargoCol] : []);
  const montoCol = findHeaderIndex(
    norm,
    p.monto,
    [cargoCol, abonoCol].filter((i) => i >= 0)
  );

  const hasSplitCols = cargoCol >= 0 && abonoCol >= 0;
  const amountMode: BankCsvAmountMode =
    hasSplitCols || ((cargoCol >= 0 || abonoCol >= 0) && montoCol < 0)
      ? 'SPLIT'
      : montoCol >= 0 || hasNegativeSample(rows, montoCol)
        ? 'SIGNED'
        : 'SPLIT';

  return {
    preset,
    fechaCol: fechaCol >= 0 ? fechaCol : 0,
    descripcionCol: descripcionCol >= 0 ? descripcionCol : Math.min(1, Math.max(0, headers.length - 1)),
    referenciaCol,
    amountMode,
    cargoCol,
    abonoCol,
    montoCol
  };
}

function parseStrictBankCsvDate(raw: string | undefined, fallbackDate: string): string {
  const clean = (raw ?? '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return fallbackDate;
  const sentinel = '__INVALID_DATE__';
  const parsed = parseBankCsvDate(clean, sentinel);
  if (parsed !== sentinel) return parsed;
  const mdy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})(?:\s.*)?$/.exec(clean);
  if (mdy) {
    const first = Number(mdy[1]);
    const second = Number(mdy[2]);
    const rawYear = mdy[3] ?? '';
    const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    if (first >= 1 && first <= 12 && second > 12 && second <= 31) {
      const dt = new Date(Date.UTC(year, first - 1, second));
      if (dt.getUTCFullYear() === year && dt.getUTCMonth() === first - 1 && dt.getUTCDate() === second) {
        return `${String(year).padStart(4, '0')}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
      }
    }
  }
  return '';
}

/**
 * Convierte filas crudas de CSV en movimientos bancarios normalizados usando el mapeo seleccionado.
 */
export function mapBankCsvRows(
  rows: string[][],
  mapping: BankCsvColumnMapping,
  fallbackDate = ''
): NormalizedBankCsvRow[] {
  const result: NormalizedBankCsvRow[] = [];

  for (const row of rows) {
    const rawFecha = mapping.fechaCol >= 0 ? row[mapping.fechaCol] : undefined;
    const fecha = parseStrictBankCsvDate(rawFecha, fallbackDate);
    if (!fecha) continue;

    const descripcion = (
      (mapping.descripcionCol >= 0 ? row[mapping.descripcionCol] : '') ?? ''
    ).trim() || 'Movimiento bancario CSV';
    const referencia = (
      (mapping.referenciaCol >= 0 ? row[mapping.referenciaCol] : '') ?? ''
    ).trim();

    let cargo = 0;
    let abono = 0;

    if (mapping.amountMode === 'SIGNED') {
      const signed = mapping.montoCol >= 0 ? parseMoneyValue(row[mapping.montoCol]) : 0;
      if (signed < 0) cargo = Math.abs(signed);
      else if (signed > 0) abono = signed;
    } else {
      const rawCargo = mapping.cargoCol >= 0 ? parseMoneyValue(row[mapping.cargoCol]) : 0;
      const rawAbono = mapping.abonoCol >= 0 ? parseMoneyValue(row[mapping.abonoCol]) : 0;
      if (rawCargo > 0) cargo += rawCargo;
      else if (rawCargo < 0) abono += Math.abs(rawCargo);
      if (rawAbono > 0) abono += rawAbono;
      else if (rawAbono < 0) cargo += Math.abs(rawAbono);
    }

    if (cargo <= 0 && abono <= 0) continue;

    result.push({ fecha, descripcion, referencia, cargo, abono });
  }

  return result;
}
