/**
 * Un estatus conclusivo del padrón 69-B prevalece sobre PRESUNTO.
 * Entre dos conclusivos manda la publicación más reciente. Si las fechas coinciden
 * o no se pueden comparar, el orden predeterminado es FAVORABLE, DEFINITIVO,
 * DESVIRTUADO. Con tie: 'next' se elige el registro entrante.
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

/** Acepta día o año primero en fechas DOF con barras o guiones. */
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

/** Código de ValidacionEFOS usado por ambos lectores de respuestas SOAP. */
export function normalizeValidacionEfos(
  raw: string | null | undefined
): '100_PRESUNTO_O_DEFINITIVO_69B' | '200_LIMPIO' {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (
    upper === '100' ||
    upper.startsWith('100_') ||
    upper.startsWith('100 -') ||
    upper.includes('PRESUNTO') ||
    upper.includes('DEFINITIV')
  ) {
    return '100_PRESUNTO_O_DEFINITIVO_69B';
  }
  return '200_LIMPIO';
}
