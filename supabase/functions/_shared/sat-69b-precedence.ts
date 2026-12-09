/**
 * Precedencia conclusiva Art. 69-B CFF (copia Deno-compatible sincronizada con src/shared/sat-69b-precedence.ts).
 *
 * Un estatus CONCLUSIVO (DEFINITIVO, DESVIRTUADO, FAVORABLE) siempre prevalece sobre
 * PRESUNTO (que es un estatus transitorio). Entre dos conclusivos gana el de fecha de
 * publicación más reciente; si no hay fechas comparables, se desempata por severidad
 * (DEFINITIVO > FAVORABLE > DESVIRTUADO) o, si se pide, por el registro más reciente.
 */
export type Sat69BSituacion = 'PRESUNTO' | 'DEFINITIVO' | 'DESVIRTUADO' | 'FAVORABLE';

export interface Sat69BPrecedenceItem {
  situacion: Sat69BSituacion;
  publicacionDof?: string | null | undefined;
}

export function normalizeSat69BSituacion(raw: unknown): Sat69BSituacion | null {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (!upper) return null;
  if (upper.includes('DEFINITIV')) return 'DEFINITIVO';
  if (upper.includes('DESVIRTUAD')) return 'DESVIRTUADO';
  if (upper.includes('SENTENCIA') || upper.includes('FAVORABLE')) return 'FAVORABLE';
  if (upper.includes('PRESUNT')) return 'PRESUNTO';
  return null;
}

export function isConclusive69B(situacion: Sat69BSituacion): boolean {
  return situacion !== 'PRESUNTO';
}

/** Interpreta fechas DOF `dd/mm/yyyy`, `dd-mm-yyyy` o `yyyy-mm-dd`; devuelve null si no es comparable. */
export function parse69BDateMs(raw?: string | null): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(text);
  let y: number;
  let m: number;
  let d: number;
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else if (dmy) {
    d = Number(dmy[1]);
    m = Number(dmy[2]);
    y = Number(dmy[3]);
  } else {
    return null;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, m - 1, d);
}

const TIE_SEVERITY: Readonly<Record<Sat69BSituacion, number>> = {
  FAVORABLE: 3,
  DEFINITIVO: 2,
  DESVIRTUADO: 1,
  PRESUNTO: 0
};

/**
 * Elige el registro más conclusivo entre el existente y el entrante.
 * `tie: 'severity'` (default) desempata por severidad; `tie: 'next'` prefiere el entrante.
 */
export function pickMostConclusive69B<T extends Sat69BPrecedenceItem>(
  prev: T | undefined | null,
  next: T,
  opts?: { tie?: 'severity' | 'next' }
): T {
  if (!prev) return next;
  const prevConclusive = isConclusive69B(prev.situacion);
  const nextConclusive = isConclusive69B(next.situacion);
  if (prevConclusive !== nextConclusive) return nextConclusive ? next : prev;

  const prevMs = parse69BDateMs(prev.publicacionDof);
  const nextMs = parse69BDateMs(next.publicacionDof);
  if (prevMs !== null && nextMs !== null && prevMs !== nextMs) {
    return nextMs > prevMs ? next : prev;
  }
  if (!prevConclusive) return next;
  if (opts?.tie === 'next') return next;
  return TIE_SEVERITY[next.situacion] >= TIE_SEVERITY[prev.situacion] ? next : prev;
}
