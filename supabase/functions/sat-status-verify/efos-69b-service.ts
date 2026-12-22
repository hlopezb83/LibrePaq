import { optionalText, queryRows, rowId } from '../_shared/query-rows.ts';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import {
  SITUACION_69B_PRECEDENCE,
  normalizeSat69BSituacion,
  pickMostConclusive69B,
  type CanonicalSat69BSituacion
} from './verify-helpers.ts';

export interface Check69BPayload {
  action: 'CHECK_69B';
  companyId?: string;
  rfcs: string[];
}

export interface Upsert69BRecordInput {
  rfc: string;
  nombre?: string;
  situacion?: string;
  fechaPublicacion?: string | null;
  publicacionDof?: string | null;
}

export interface Upsert69BBatchPayload {
  action: 'UPSERT_69B_BATCH';
  companyId?: string;
  records: Upsert69BRecordInput[];
}

export type Sat69BSituacion = 'PRESUNTO' | 'DEFINITIVO' | 'DESVIRTUADO' | 'SENTENCIA_FAVORABLE';
export type ThirdParty69BStatus = 'LIMPIO' | 'PRESUNTO_EFOS' | 'DEFINITIVO_EFOS' | 'DESVIRTUADO';
export { SITUACION_69B_PRECEDENCE };

export const MAX_CHECK_69B_RFCS = 500;
const MAX_UPSERT_69B_BATCH = 1500;
const RFC_69B_REGEX = /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/;

export type Check69BServiceResult =
  | {
      ok: true;
      status: 200;
      action: 'CHECK_69B';
      checkedCount: number;
      foundCount: number;
      matches: Array<{
        rfc: string;
        nombre: string | null;
        situacion: Sat69BSituacion;
        estatus69b: ThirdParty69BStatus;
        fechaOficio: string | null;
        publicacionDof: string | null;
      }>;
      updatedThirdPartiesCount: number;
      updatedThirdParties: Array<{ id: string; rfc: string; estatus69b: string }>;
    }
  | { ok: false; status: number; error: string };

export type Upsert69BServiceResult =
  | {
      ok: true;
      status: 200;
      action: 'UPSERT_69B_BATCH';
      upsertedCount: number;
      skippedConclusiveCount: number;
    }
  | { ok: false; status: number; error: string };

function normalizeRfc(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
}

function parseValidEfosSituacion(raw: unknown): {
  situacion: Sat69BSituacion;
  estatus69b: ThirdParty69BStatus;
} | null {
  const upper = String(raw || '').trim().toUpperCase();
  if (!upper) return null;
  if (/^DEFINITIV[OA]S?(?:_EFOS)?$/.test(upper)) return { situacion: 'DEFINITIVO', estatus69b: 'DEFINITIVO_EFOS' };
  if (/^PRESUNT[OA]S?(?:_EFOS)?$/.test(upper)) return { situacion: 'PRESUNTO', estatus69b: 'PRESUNTO_EFOS' };
  if (/^DESVIRTUAD[OA]S?$/.test(upper)) return { situacion: 'DESVIRTUADO', estatus69b: 'DESVIRTUADO' };
  if (/^(?:SENTENCIAS?[\s_-]+)?FAVORABLES?$/.test(upper)) {
    return { situacion: 'SENTENCIA_FAVORABLE', estatus69b: 'LIMPIO' };
  }
  return null;
}

/** Consulta RFCs en `public.sat_efos_69b` y sincroniza `third_parties.estatus_69b` de la empresa. */
export async function checkEfos69B(
  supabase: SupabaseClient,
  payload: Check69BPayload
): Promise<Check69BServiceResult> {
  if (payload.companyId !== undefined && typeof payload.companyId !== 'string') {
    return { ok: false, status: 400, error: 'companyId inválido' };
  }
  const normalizedCompanyId = typeof payload.companyId === 'string' ? payload.companyId.trim() : '';

  if (!Array.isArray(payload.rfcs)) {
    return { ok: false, status: 400, error: 'rfcs debe ser un arreglo' };
  }

  const normalizedRfcs = Array.from(
    new Set(payload.rfcs.map(normalizeRfc).filter((rfc) => rfc.length > 0))
  );

  if (normalizedRfcs.length > MAX_CHECK_69B_RFCS) {
    return {
      ok: false,
      status: 400,
      error: `Máximo ${MAX_CHECK_69B_RFCS} RFCs por llamada en CHECK_69B (recibidos: ${normalizedRfcs.length})`
    };
  }

  if (normalizedRfcs.length === 0) {
    return {
      ok: true,
      status: 200,
      action: 'CHECK_69B',
      checkedCount: 0,
      foundCount: 0,
      matches: [],
      updatedThirdPartiesCount: 0,
      updatedThirdParties: []
    };
  }

  const efosRows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < normalizedRfcs.length; i += 200) {
    const chunk = normalizedRfcs.slice(i, i + 200);
    const { data, error } = await supabase.from('sat_efos_69b').select('*').in('rfc', chunk);
    if (error) return { ok: false, status: 500, error: `Error consultando sat_efos_69b: ${error.message}` };
    if (data) efosRows.push(...queryRows(data));
  }

  const matches: Array<{
    rfc: string;
    nombre: string | null;
    situacion: Sat69BSituacion;
    estatus69b: ThirdParty69BStatus;
    fechaOficio: string | null;
    publicacionDof: string | null;
  }> = [];

  const rfcsByThirdPartyStatus = new Map<ThirdParty69BStatus, string[]>();
  const seenMatchRfcs = new Set<string>();
  const bestByRfc = new Map<
    string,
    { situacion: CanonicalSat69BSituacion; publicacionDof: string | null; row: Record<string, unknown> }
  >();

  for (const row of efosRows) {
    const rfc = normalizeRfc(String(row.rfc ?? ''));
    if (!rfc) continue;
    const prev = bestByRfc.get(rfc);
    const label = row.situacion ?? row.estatus ?? row.status;
    const situacion = normalizeSat69BSituacion(label);
    if (!situacion || !parseValidEfosSituacion(label)) {
      return { ok: false, status: 409, error: 'Registro 69-B sin clasificación válida. Revise el padrón antes de sincronizar.' };
    }
    const publicacionDof = (row.fecha_publicacion ?? row.publicacion_dof ?? row.fecha_publicacion_dof ?? null) as
      | string
      | null;
    bestByRfc.set(rfc, pickMostConclusive69B(prev, { situacion, publicacionDof, row }));
  }

  for (const { row } of bestByRfc.values()) {
    const rfc = normalizeRfc(String(row.rfc ?? ''));
    if (!rfc || seenMatchRfcs.has(rfc)) continue;
    seenMatchRfcs.add(rfc);

    const parsed = parseValidEfosSituacion(row.situacion ?? row.estatus ?? row.status);
    if (!parsed) return { ok: false, status: 409, error: 'Registro 69-B sin clasificación válida' };
    const { situacion, estatus69b } = parsed;
    matches.push({
      rfc,
      nombre: (row.nombre ?? row.razon_social ?? row.contribuyente ?? null) as string | null,
      situacion,
      estatus69b,
      fechaOficio: (row.fecha_oficio ?? row.numero_oficio ?? null) as string | null,
      publicacionDof: (row.fecha_publicacion ?? row.publicacion_dof ?? row.fecha_publicacion_dof ?? null) as string | null
    });

    const list = rfcsByThirdPartyStatus.get(estatus69b) ?? [];
    list.push(rfc);
    rfcsByThirdPartyStatus.set(estatus69b, list);
  }

  const updatedThirdParties: Array<{ id: string; rfc: string; estatus69b: string }> = [];
  const nowIso = new Date().toISOString();

  if (normalizedCompanyId) {
    for (const [estatus69b, rfcsForStatus] of rfcsByThirdPartyStatus.entries()) {
      const { data: updatedRows, error: updErr } = await supabase
        .from('third_parties')
        .update({ estatus_69b: estatus69b, updated_at: nowIso })
        .eq('company_id', normalizedCompanyId)
        .in('rfc', rfcsForStatus)
        .select('id, rfc, estatus_69b');
      if (updErr) return { ok: false, status: 500, error: `Error actualizando third_parties: ${updErr.message}` };
      for (const row of updatedRows || []) {
        updatedThirdParties.push({ id: String(row.id), rfc: String(row.rfc), estatus69b: String(row.estatus_69b) });
      }
    }
  }

  return {
    ok: true,
    status: 200,
    action: 'CHECK_69B',
    checkedCount: normalizedRfcs.length,
    foundCount: matches.length,
    matches,
    updatedThirdPartiesCount: updatedThirdParties.length,
    updatedThirdParties
  };
}

/** Inserta/actualiza un lote del padrón oficial 69-B en `public.sat_efos_69b` con privilegios service_role. */
export async function upsertEfos69BBatch(
  supabase: SupabaseClient,
  payload: Upsert69BBatchPayload
): Promise<Upsert69BServiceResult> {
  if (!Array.isArray(payload.records)) {
    return { ok: false, status: 400, error: 'records debe ser un arreglo' };
  }
  if (payload.records.length > MAX_UPSERT_69B_BATCH) {
    return {
      ok: false,
      status: 400,
      error: `Máximo ${MAX_UPSERT_69B_BATCH} registros por lote en UPSERT_69B_BATCH (recibidos: ${payload.records.length})`
    };
  }

  const nowIso = new Date().toISOString();
  interface Deduped69BEntry {
    rfc: string;
    nombre: string;
    situacion: CanonicalSat69BSituacion;
    status: ThirdParty69BStatus;
    publicacionDof: string | null;
    fecha_publicacion: string | null;
    updated_at: string;
  }
  const deduped = new Map<string, Deduped69BEntry>();

  for (const [index, raw] of payload.records.entries()) {
    const rfc = normalizeRfc(raw?.rfc || '');
    if (!RFC_69B_REGEX.test(rfc)) continue;
    const parsed = parseValidEfosSituacion(raw?.situacion);
    const canonicalSituacion = normalizeSat69BSituacion(raw?.situacion);
    if (!parsed || !canonicalSituacion) {
      return { ok: false, status: 400, error: `Situación 69-B desconocida en la fila ${index + 1}. Revise el lote antes de cargarlo.` };
    }
    const rawFechaPub = raw?.fechaPublicacion ?? raw?.publicacionDof ?? null;
    const fechaPub = rawFechaPub ? String(rawFechaPub).trim().slice(0, 60) : null;
    const prev = deduped.get(rfc);
    const candidate = {
      rfc,
      nombre: String(raw?.nombre || '').trim().slice(0, 300),
      situacion: canonicalSituacion,
      status: parsed.estatus69b,
      publicacionDof: fechaPub,
      fecha_publicacion: fechaPub,
      updated_at: nowIso
    };
    const winner = pickMostConclusive69B(prev, candidate);
    deduped.set(rfc, {
      rfc,
      nombre: winner.nombre || prev?.nombre || '',
      situacion: winner.situacion,
      status: winner.status,
      publicacionDof: winner.publicacionDof ?? prev?.publicacionDof ?? null,
      fecha_publicacion: winner.fecha_publicacion ?? prev?.fecha_publicacion ?? null,
      updated_at: nowIso
    });
  }

  let rows = Array.from(deduped.values()).map((entry) => ({
    rfc: entry.rfc,
    nombre: entry.nombre,
    situacion: entry.situacion,
    fecha_publicacion: entry.fecha_publicacion,
    updated_at: entry.updated_at,
    status: entry.status
  }));

  let skippedConclusiveCount = 0;
  if (rows.length > 0) {
    const existingByRfc = new Map<string, { situacion: CanonicalSat69BSituacion; publicacionDof: string | null }>();
    for (let i = 0; i < rows.length; i += 200) {
      const rfcChunk = rows.slice(i, i + 200).map((r) => r.rfc);
      const { data: existingRows, error: exErr } = await supabase
        .from('sat_efos_69b')
        .select('rfc, situacion, fecha_publicacion')
        .in('rfc', rfcChunk);
      if (exErr) return { ok: false, status: 500, error: `Error consultando padrón 69-B existente: ${exErr.message}` };
      for (const ex of queryRows(existingRows)) {
        const canonical = normalizeSat69BSituacion(optionalText(ex.situacion));
        if (!canonical || !parseValidEfosSituacion(ex.situacion)) {
          return { ok: false, status: 409, error: 'Registro previo 69-B sin clasificación válida. Revise el padrón.' };
        }
        existingByRfc.set(normalizeRfc(rowId(ex.rfc)), { situacion: canonical, publicacionDof: optionalText(ex.fecha_publicacion) });
      }
    }
    const kept = rows.filter((r) => {
      const existing = existingByRfc.get(r.rfc);
      if (!existing) return true;
      const incoming = { situacion: r.situacion, publicacionDof: r.fecha_publicacion };
      if (pickMostConclusive69B(existing, incoming, { tie: 'next' }) !== incoming) return false;
      if (existing.situacion === r.situacion && !r.fecha_publicacion) r.fecha_publicacion = existing.publicacionDof;
      return true;
    });
    skippedConclusiveCount = rows.length - kept.length;
    rows = kept;
  }
  const dbRows = rows;

  if (dbRows.length === 0) {
    return { ok: true, status: 200, action: 'UPSERT_69B_BATCH', upsertedCount: 0, skippedConclusiveCount };
  }

  for (let i = 0; i < dbRows.length; i += 500) {
    const chunk = dbRows.slice(i, i + 500);
    const { error } = await supabase.from('sat_efos_69b').upsert(chunk, { onConflict: 'rfc' });
    if (error) return { ok: false, status: 500, error: `Error guardando padrón 69-B en sat_efos_69b: ${error.message}` };
  }

  return {
    ok: true,
    status: 200,
    action: 'UPSERT_69B_BATCH',
    upsertedCount: dbRows.length,
    skippedConclusiveCount
  };
}
