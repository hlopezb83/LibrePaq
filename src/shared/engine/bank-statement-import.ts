import { bankLineDedupKey } from './bank-line-dedup';
import { fromCents, toCents } from './invariants-and-math';

export interface IncomingBankCsvLine {
  fecha: string;
  referencia: string;
  descripcion: string;
  cargoBanco: number;
  abonoBanco: number;
}

export interface ImportBankPdfLineInput {
  fecha: string;
  referencia: string;
  descripcion: string;
  cargoBanco?: number;
  abonoBanco?: number;
  cargo?: number;
  abono?: number;
}

export function bankPdfLine(line: ImportBankPdfLineInput): IncomingBankCsvLine {
  return {
    fecha: line.fecha,
    referencia: line.referencia || 'MOV-BANCO',
    descripcion: line.descripcion || 'Movimiento PDF bancario',
    cargoBanco: Number(line.cargoBanco ?? line.cargo ?? 0),
    abonoBanco: Number(line.abonoBanco ?? line.abono ?? 0)
  };
}

export function validateBankLineAmounts(
  rawCargo: unknown,
  rawAbono: unknown
): { cargo: number; abono: number } {
  const c = Number(rawCargo ?? 0);
  const a = Number(rawAbono ?? 0);
  if (!Number.isFinite(c) || !Number.isFinite(a) || c < 0 || a < 0) {
    throw new Error('Los importes bancarios de cargo y abono deben ser mayores o iguales a cero.');
  }
  const cargoCents = toCents(c);
  const abonoCents = toCents(a);
  if (cargoCents === 0 && abonoCents === 0) {
    throw new Error('Cada movimiento bancario debe tener un importe mayor a cero.');
  }
  if (cargoCents > 0 && abonoCents > 0) {
    throw new Error('Un movimiento bancario no puede tener cargo y abono simultáneos.');
  }
  return { cargo: fromCents(cargoCents), abono: fromCents(abonoCents) };
}

/**
 * Deduplica movimientos bancarios por conteo de ocurrencias sobre `(fecha, referencia, descripcion, cargo, abono)`,
 * preservando cargos/abonos repetidos legítimos en el mismo día.
 */
export function deduplicateBankLinesByOccurrence<T extends IncomingBankCsvLine>(
  incoming: readonly T[],
  existing: ReadonlyArray<{
    fecha?: unknown;
    referencia?: unknown;
    descripcion?: unknown;
    cargo_banco?: unknown;
    abono_banco?: unknown;
  }>
): T[] {
  const existingCounts = new Map<string, number>();
  for (const row of existing) {
    const key = bankLineDedupKey({
      fecha: String(row.fecha || ''),
      referencia: row.referencia == null ? null : String(row.referencia),
      descripcion: row.descripcion == null ? null : String(row.descripcion),
      cargoBanco: Number(row.cargo_banco || 0),
      abonoBanco: Number(row.abono_banco || 0)
    });
    existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
  }
  const result: T[] = [];
  for (const line of incoming) {
    const key = bankLineDedupKey({
      fecha: line.fecha,
      referencia: line.referencia,
      descripcion: line.descripcion,
      cargoBanco: line.cargoBanco,
      abonoBanco: line.abonoBanco
    });
    const remaining = existingCounts.get(key) ?? 0;
    if (remaining > 0) {
      existingCounts.set(key, remaining - 1);
    } else {
      result.push(line);
    }
  }
  return result;
}
