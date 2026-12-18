import { fromCents, toCents } from './invariants-and-math';

/** Referencias sintéticas generadas por la importación (no identifican al movimiento en el banco). */
function isSyntheticBankRef(ref: string | null | undefined): boolean {
  const clean = (ref ?? '').trim().toUpperCase();
  return !clean || clean === 'MOV-BANCO' || /^CSV-\d+$/.test(clean);
}

/**
 * Llave de deduplicación de línea bancaria `(fecha, referencia, descripcion, cargo, abono)`.
 * Paridad Supabase <-> SQLite (P0-21): la referencia real forma parte de la llave; las sintéticas
 * (`CSV-###`, `MOV-BANCO`, vacía) se normalizan a un marcador estable.
 */
export function bankLineDedupKey(params: {
  fecha: string;
  referencia?: string | null;
  descripcion?: string | null;
  cargoBanco?: number | null;
  abonoBanco?: number | null;
}): string {
  const fecha = String(params.fecha || '').slice(0, 10);
  const normDesc = (params.descripcion ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const cargo = fromCents(toCents(params.cargoBanco)).toFixed(2);
  const abono = fromCents(toCents(params.abonoBanco)).toFixed(2);
  const refPart = isSyntheticBankRef(params.referencia)
    ? '__SYNTHETIC__'
    : (params.referencia ?? '').trim().toUpperCase();
  return [fecha, refPart, normDesc, cargo, abono]
    .map((field) => field.replace(/%/g, '%25').replace(/\|/g, '%7C')).join('|');
}

/**
 * Corte histórico de conciliación (P1-07): `(ejercicio, periodo) <= (corteEjercicio, cortePeriodo)`,
 * no solo igualdad de periodo.
 */
export function isOnOrBeforeCutoff(
  ejercicio: number,
  periodo: number,
  cutoffEjercicio: number,
  cutoffPeriodo: number
): boolean {
  return ejercicio < cutoffEjercicio || (ejercicio === cutoffEjercicio && periodo <= cutoffPeriodo);
}
