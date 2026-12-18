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

export interface ParsedBankStatementRow {
  fecha: string;
  referencia: string;
  descripcion: string;
  cargoBanco: number;
  abonoBanco: number;
}

export function isBankSummaryRow(value?: string): boolean {
  return /^(?:total(?:es)?|saldo(?: final| inicial)?|subtotal)\b/i.test(value?.trim() ?? '');
}

export function parseCleanMoney(val: string | undefined): number {
  if (!val) return 0;
  let clean = val.trim().replace(/^["']|["']$/g, '').replace(/\s/g, '')
    .replace(/^([(+-]?)(?:usd|eur|mxn|\$)\$?/i, '$1')
    .replace(/(?:usd|eur|mxn)([)-]?)$/i, '$1');
  if (!clean || clean === '-') return 0;
  const isParensNegative = /^\(.*\)$/.test(clean);
  if (isParensNegative) clean = clean.slice(1, -1);
  const isTrailingNegative = clean.endsWith('-') && clean.length > 1;
  if (isTrailingNegative) clean = clean.slice(0, -1);
  if (!clean || clean === '-') return 0;
  if (/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(clean)) {
    clean = clean.replace(/\./g, '').replace(',', '.');
  } else if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(clean)) {
    clean = clean.replace(/,/g, '');
  } else if (!/^[+-]?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(clean)) {
    return NaN;
  }
  const num = Number(clean);
  if (!Number.isFinite(num)) return NaN;
  const isNegative = isParensNegative || isTrailingNegative || num < 0;
  const signed = isNegative ? -Math.abs(num) : Math.abs(num);
  return Number(signed.toFixed(2));
}

export function parseCargoAbonoFlag(raw: string | undefined): 'CARGO' | 'ABONO' | null {
  if (/\d/.test(raw ?? '')) return null;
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

export function buildIndicatorOrSignedRow(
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

export function buildSignedAmountRow(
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
