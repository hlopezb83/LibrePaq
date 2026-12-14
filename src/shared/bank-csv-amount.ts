import { parseBankCsvDate } from './csv-bank-parser';
import { type BankCsvColumnMapping, type NormalizedBankCsvRow } from './bank-csv-layout';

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
