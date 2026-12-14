import type { PolizaType } from '../../shared/types';

export function parseStrictImportAmount(raw: unknown): number {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const isParenNeg = /^\(([^()]+)\)$/.test(s);
  const inner = isParenNeg ? s.slice(1, -1).trim() : s;
  const cleaned = inner.replace(/[\s$,]/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? (isParenNeg ? -Math.abs(num) : num) : Number.NaN;
}

export interface RawImportGroup {
  key: string;
  fecha: string;
  tipo: PolizaType;
  folio?: string;
  concepto: string;
  /** Ronda 16 (P2-10): periodo contable explícito 1..13 (13 = Ajuste/Cierre Anual). */
  periodo?: number | null;
  /** Valor crudo no válido capturado en la columna/indicador de periodo. */
  periodoInvalido?: string;
  warnings: string[];
  rows: Array<{
    code: string;
    ref: string;
    concepto: string;
    cargo: number;
    abono: number;
    uuid: string | null;
  }>;
}

/**
 * Ronda 16 (P2-10): interpreta la columna opcional "Periodo" (1..13).
 * Acepta `13`, `P13`, `M13`, `Periodo 13`, `Cierre`, `Ajuste`. Devuelve `undefined` si está vacía
 * y `null` si el valor no es interpretable.
 */
export function parsePolizaImportPeriodo(raw: string | null | undefined): number | null | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return undefined;
  if (/^(CIERRE|AJUSTE|CIERRE ANUAL|AJUSTE ANUAL)$/.test(s)) return 13;
  const m = /^(?:P|M|PERIODO|MES)?\s*[-_ ]?\s*(\d{1,2})$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 13 ? n : null;
}

/** Indicador de periodo 13 / póliza de cierre en el registro P de CONTPAQi TXT. */
export function isContpaqiClosingToken(token: string): boolean {
  return /^(P13|M13|PERIODO[-_ ]?13|MES[-_ ]?13|CIERRE|CIERRE[-_ ]?ANUAL|AJUSTE[-_ ]?13)$/i.test(token.trim());
}

export function normalizePolizaImportTipo(raw: string): PolizaType {
  const u = raw.trim().toUpperCase();
  if (u === '1' || u.startsWith('ING')) return 'INGRESO';
  if (u === '2' || u.startsWith('EGR')) return 'EGRESO';
  return 'DIARIO';
}

export function excelSerialToIsoDate(serial: number): string {
  const wholeDays = Math.floor(serial);
  const baseMs = wholeDays >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
  const dt = new Date(baseMs + wholeDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidCalendarIsoDate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

export function normalizePolizaImportDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
  }
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num >= 20_000 && num <= 80_000) return excelSerialToIsoDate(num);
  }
  return s;
}

export function parseDelimitedLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}
