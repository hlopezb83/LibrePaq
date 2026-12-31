import { buildHeaderColumnMap } from './csv-bank-columns';
import { type NormalizedBankCsvRow, type BankCsvPresetId, type BankCsvAmountMode, type BankCsvColumnMapping } from './bank-csv-layout';
export { type BankCsvPresetId, type BankCsvPreset, BANK_CSV_PRESETS, type BankCsvAmountMode, type BankCsvColumnMapping, type ParsedRawBankCsv, type NormalizedBankCsvRow } from './bank-csv-layout';
import { hasNegativeSample } from './bank-csv-amount';
export { mapBankCsvRows } from './bank-csv-amount';
export { parseRawBankCsv, readBankCsv } from './bank-csv-source';

export function toBankStatementLine(row: NormalizedBankCsvRow) {
  return {
    fecha: row.fecha,
    referencia: row.referencia,
    descripcion: row.descripcion,
    cargoBanco: row.cargo,
    abonoBanco: row.abono
  };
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

function findHeaderIndex(normHeaders: string[], patterns: ReadonlyArray<RegExp>, excludeIdx: number[] = []): number {
  for (const rx of patterns) {
    const idx = normHeaders.findIndex((h, i) => !excludeIdx.includes(i) && rx.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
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
  const tipoCol = buildHeaderColumnMap(headers)?.tipoIdx ?? -1;
  const cargoCol = findHeaderIndex(norm, p.cargo, [tipoCol]);
  const abonoCol = findHeaderIndex(norm, p.abono, [tipoCol, cargoCol]);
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
    montoCol,
    tipoCol
  };
}
