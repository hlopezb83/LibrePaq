import { parseBankCsvDate, parseCleanMoney as parseMoneyValue } from './bank-csv-values';
import { type BankCsvColumnMapping, type NormalizedBankCsvRow } from './bank-csv-layout';

export function hasNegativeSample(rows: string[][], colIdx: number): boolean {
  if (colIdx < 0) return false;
  return rows.slice(0, 20).some((r) => parseMoneyValue(r[colIdx]) < 0);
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

  for (const [index, row] of rows.entries()) {
    const rawFecha = mapping.fechaCol >= 0 ? row[mapping.fechaCol] : undefined;
    const fecha = parseStrictBankCsvDate(rawFecha, fallbackDate);
    if (!fecha) continue;

    const descripcion = (
      (mapping.descripcionCol >= 0 ? row[mapping.descripcionCol] : '') ?? ''
    ).trim() || 'Movimiento bancario CSV';
    const referencia = (
      (mapping.referenciaCol >= 0 ? row[mapping.referenciaCol] : '') ?? ''
    ).trim();

    const amount = (column: number) => {
      const value = parseMoneyValue(row[column]);
      if (!Number.isFinite(value)) throw new Error('Importe bancario inválido en el registro ' + (index + 2));
      return value;
    };
    let cargo = 0;
    let abono = 0;

    if (mapping.amountMode === 'SIGNED') {
      const signed = mapping.montoCol >= 0 ? amount(mapping.montoCol) : 0;
      if (signed < 0) cargo = Math.abs(signed);
      else if (signed > 0) abono = signed;
    } else {
      const rawCargo = mapping.cargoCol >= 0 ? amount(mapping.cargoCol) : 0;
      const rawAbono = mapping.abonoCol >= 0 ? amount(mapping.abonoCol) : 0;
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
