import { db } from '../connection';
import { normalizeRfc69BKey } from '../../shared/sat-69b';
import { normalizeSat69BSituacion, pickMostConclusive69B, type Sat69BSituacion } from '../../shared/sat-69b-precedence';

export const MAX_SAT_69B_BATCH = 1500;

const RFC_69B_REGEX = /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/;

interface Sat69BRowDraft {
  rfc: string;
  nombre: string;
  situacion: Sat69BSituacion;
  publicacionDof: string | null;
}

export interface Sat69BBatchResult {
  upsertedCount: number;
  skippedCount: number;
}

function clean(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

/**
 * Inserta/actualiza un lote del padrón 69-B en `sat_efos_69b` (SQLite).
 * - Normaliza el RFC con `normalizeRfc69BKey` y descarta RFCs inválidos o situaciones desconocidas.
 * - Deduplica dentro del lote y contra lo ya guardado con precedencia conclusiva:
 *   DEFINITIVO/DESVIRTUADO/FAVORABLE prevalecen sobre PRESUNTO.
 */
export function upsertSat69BBatchRepo(records: readonly unknown[]): Sat69BBatchResult {
  const drafts = new Map<string, Sat69BRowDraft>();
  let skippedCount = 0;

  for (const raw of records) {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const rfc = normalizeRfc69BKey(clean(item.rfc, 20));
    const situacion = normalizeSat69BSituacion(item.situacion);
    if (!RFC_69B_REGEX.test(rfc) || !situacion) {
      skippedCount += 1;
      continue;
    }
    const fecha = clean(item.fechaPublicacion ?? item.publicacionDof, 60) || null;
    const prev = drafts.get(rfc);
    const candidate: Sat69BRowDraft = {
      rfc,
      nombre: clean(item.nombre, 300),
      situacion,
      publicacionDof: fecha
    };
    const winner = pickMostConclusive69B(prev, candidate);
    drafts.set(rfc, winner.nombre || !prev?.nombre ? winner : { ...winner, nombre: prev.nombre });
  }

  const selectStmt = db.prepare('SELECT situacion, fecha_publicacion FROM sat_efos_69b WHERE rfc = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO sat_efos_69b (rfc, nombre, situacion, fecha_publicacion, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(rfc) DO UPDATE SET
      nombre = CASE WHEN excluded.nombre <> '' THEN excluded.nombre ELSE sat_efos_69b.nombre END,
      situacion = excluded.situacion,
      fecha_publicacion = excluded.fecha_publicacion,
      updated_at = excluded.updated_at
  `);

  let upsertedCount = 0;
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const draft of drafts.values()) {
      const stored = selectStmt.get(draft.rfc) as
        | { situacion?: string | null; fecha_publicacion?: string | null }
        | null;
      const storedSit = normalizeSat69BSituacion(stored?.situacion);
      let finalDraft = draft;
      if (storedSit) {
        const storedDraft: Sat69BRowDraft = {
          rfc: draft.rfc,
          nombre: '',
          situacion: storedSit,
          publicacionDof: stored?.fecha_publicacion ?? null
        };
        // El lote entrante es la fuente más reciente: en empate conclusivo prevalece.
        finalDraft = pickMostConclusive69B(storedDraft, draft, { tie: 'next' });
        if (finalDraft === storedDraft) {
          skippedCount += 1;
          continue;
        }
      }
      upsertStmt.run(finalDraft.rfc, finalDraft.nombre, finalDraft.situacion, finalDraft.publicacionDof, nowIso);
      upsertedCount += 1;
    }
  });
  tx();

  return { upsertedCount, skippedCount };
}
