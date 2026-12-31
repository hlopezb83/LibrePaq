import type { Efos69BStatus } from './types';
import { decodeSat69BCsvBytes, parseSat69BCsv, type Sat69BParseResult, type Sat69BRecord } from './sat-69b-parser';
import { normalizeSat69BSituacion, pickMostConclusive69B, type Sat69BSituacion } from './sat-69b-precedence';
import { normalizeRfc69BKey, getLoaded69BDatabase } from './sat-69b-store';
export { INITIAL_EFOS_DATABASE, type Sat69BMeta, type Sat69BStorageAdapter, normalizeRfc69BKey, setSat69BStorageAdapter, reset69BDatabaseCache, getLoaded69BDatabase, save69BDatabase, getLoaded69BMeta } from './sat-69b-store';

export {
  decodeSat69BCsvBytes,
  parseSat69BCsv,
  type Sat69BParseResult,
  type Sat69BRecord
};

export { pickMostConclusive69B, type Sat69BSituacion } from './sat-69b-precedence';

/** Fusiona coincidencias 69-B obtenidas desde la nube en el caché en memoria para consulta inmediata en UI. */
export function merge69BCloudMatches(
  matches: Array<{
    rfc: string;
    nombre?: string | null;
    situacion: string;
    estatus69b?: Efos69BStatus;
    fechaOficio?: string | null;
    publicacionDof?: string | null;
  }>
): void {
  if (!matches || matches.length === 0) return;
  const db = getLoaded69BDatabase();
  for (const m of matches) {
    const cleanRfc = normalizeRfc69BKey(m.rfc);
    if (!cleanRfc) continue;
    const situacion: Sat69BRecord['situacion'] | null = normalizeSat69BSituacion(m.situacion);
    if (!situacion && !m.estatus69b) continue;
    const resolvedSituacion: Sat69BRecord['situacion'] =
      situacion ??
      (m.estatus69b === 'DEFINITIVO_EFOS'
        ? 'DEFINITIVO'
        : m.estatus69b === 'DESVIRTUADO'
          ? 'DESVIRTUADO'
          : m.estatus69b === 'LIMPIO'
            ? 'FAVORABLE'
            : 'PRESUNTO');
    const status: Efos69BStatus =
      m.estatus69b ||
      (resolvedSituacion === 'DEFINITIVO'
        ? 'DEFINITIVO_EFOS'
        : resolvedSituacion === 'DESVIRTUADO'
          ? 'DESVIRTUADO'
          : resolvedSituacion === 'FAVORABLE'
            ? 'LIMPIO'
            : 'PRESUNTO_EFOS');
    const incoming: Sat69BRecord = {
      rfc: cleanRfc,
      nombre: m.nombre || '',
      situacion: resolvedSituacion,
      status,
      ...(m.fechaOficio ? { fechaOficio: m.fechaOficio } : {}),
      ...(m.publicacionDof ? { publicacionDof: m.publicacionDof } : {})
    };
    const prev = db.get(cleanRfc);
    const winner = pickMostConclusive69B(prev, incoming, { tie: 'next' });
    db.set(cleanRfc, winner.nombre || !prev?.nombre ? winner : { ...winner, nombre: prev.nombre });
  }
}

/**
 * Consulta rápida del estatus 69-B de un RFC específico
 */
export function checkRfc69BStatus(rfc: string): {
  isEfos: boolean;
  status: Efos69BStatus;
  record?: Sat69BRecord;
} {
  const cleanRfc = normalizeRfc69BKey(rfc);
  const db = getLoaded69BDatabase();
  const found = db.get(cleanRfc);

  if (!found) {
    return { isEfos: false, status: 'LIMPIO' };
  }

  return {
    isEfos: found.status === 'DEFINITIVO_EFOS' || found.status === 'PRESUNTO_EFOS',
    status: found.status,
    record: found
  };
}

export const SAT_69B_BATCH_SIZE = 1000;
export interface Batch69BInput {
  rfc: string;
  nombre: string;
  situacion: string;
  publicacionDof?: string | null | undefined;
}

export function batch69BRecord({ rfc, nombre, situacion, publicacionDof }: Batch69BInput) {
  return { rfc, nombre, situacion, publicacionDof: publicacionDof ?? null };
}

/** Deduplica por RFC conservando la resolución más conclusiva (por fecha DOF y estatus 69-B). */
export function dedupe69BRecordsByPrecedence(records: Sat69BRecord[]): Sat69BRecord[] {
  const best = new Map<string, { situacion: Sat69BSituacion; publicacionDof: string | null; rec: Sat69BRecord }>();
  for (const r of records) {
    const key = String(r.rfc || '').trim().toUpperCase();
    if (!key) continue;
    const situacion = normalizeSat69BSituacion(r.situacion) ?? 'PRESUNTO';
    const candidate = { situacion, publicacionDof: r.publicacionDof ?? null, rec: r };
    best.set(key, pickMostConclusive69B(best.get(key), candidate));
  }
  return Array.from(best.values()).map((entry) => entry.rec);
}
