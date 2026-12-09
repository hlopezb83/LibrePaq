import { storeFielCredentials } from './fiel-store.ts';
import { ingestSatPackage, MAX_SINGLE_FILE_UNCOMPRESSED_BYTES, MAX_TOTAL_UNCOMPRESSED_BYTES, MAX_XML_FILES_PER_PACKAGE } from './package-ingest.ts';
import { jsonResponse, type SatRequestPayload, type SupabaseClient } from './sat-client.ts';
import { requestSatDownload } from './solicita-service.ts';
import { type CronSweepServiceResult } from './verifica-outcome.ts';
import { verifySatDownloads } from './verifica-service.ts';

export async function sweepDueSatCompanies(
  supabase: SupabaseClient,
  maxCompanies: number
): Promise<CronSweepServiceResult> {
  const limitCompanies = Math.max(1, Math.min(10, Math.floor(maxCompanies) || 5));
  const nowIso = new Date().toISOString();

  const { data: rows, error: queryErr } = await supabase
    .from('sat_download_requests')
    .select('company_id')
    .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
    .or(`sync_locked_until.is.null,sync_locked_until.lt.${nowIso}`)
    .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
    .order('created_at', { ascending: true })
    .limit(50);

  if (queryErr) {
    return { ok: false, status: 500, error: `Error consultando pendientes: ${queryErr.message}` };
  }

  const companyIds: string[] = [];
  const seen = new Set<string>();
  for (const row of rows || []) {
    const cid = String((row as { company_id?: string }).company_id || '').trim();
    if (!cid || seen.has(cid)) continue;
    seen.add(cid);
    companyIds.push(cid);
    if (companyIds.length >= limitCompanies) break;
  }

  const summaries: Array<{ companyId: string; status: number }> = [];
  for (const companyId of companyIds) {
    try {
      const outcome = await verifySatDownloads(
        supabase,
        { action: 'verifica-descarga', companyId },
        { ignoreBackoff: false }
      );
      summaries.push({ companyId, status: outcome.status });
    } catch (err) {
      console.warn('[SAT Cron Sweep Error]', companyId, err);
      summaries.push({ companyId, status: 500 });
    }
  }

  return { ok: true, status: 200, sweptCompanies: companyIds.length, summaries };
}

export {
  ingestSatPackage,
  MAX_SINGLE_FILE_UNCOMPRESSED_BYTES,
  MAX_TOTAL_UNCOMPRESSED_BYTES,
  MAX_XML_FILES_PER_PACKAGE,
  requestSatDownload,
  storeFielCredentials,
  verifySatDownloads
};

export async function handleStoreFiel(
  supabase: SupabaseClient,
  payload: SatRequestPayload,
  headers: Record<string, string>
): Promise<Response> {
  const res = await storeFielCredentials(supabase, payload);
  if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status, headers);
  return jsonResponse({ ok: true, message: res.message, fielStatus: res.fielStatus }, res.status, headers);
}

export async function handleSolicitaDescarga(
  supabase: SupabaseClient,
  payload: SatRequestPayload,
  headers: Record<string, string>
): Promise<Response> {
  const res = await requestSatDownload(supabase, payload);
  if (!res.ok) {
    return jsonResponse(
      { ok: false, ...(res.code ? { code: res.code } : {}), error: res.error },
      res.status,
      headers
    );
  }
  return jsonResponse(
    {
      ok: true,
      requestRecord: res.requestRecord,
      requestRecords: res.requestRecords,
      ...(res.partialErrors ? { partialErrors: res.partialErrors } : {}),
      hasPrivateKey: res.hasPrivateKey
    },
    res.status,
    headers
  );
}

export async function handleVerificaDescarga(
  supabase: SupabaseClient,
  payload: SatRequestPayload,
  headers: Record<string, string>,
  options?: { ignoreBackoff?: boolean }
): Promise<Response> {
  const res = await verifySatDownloads(supabase, payload, options);
  if (!res.ok) {
    return jsonResponse(
      { ok: false, ...(res.code ? { code: res.code } : {}), error: res.error },
      res.status,
      headers
    );
  }
  return jsonResponse(
    {
      ok: true,
      message: res.message,
      ...(res.updatedCount !== undefined ? { updatedCount: res.updatedCount } : {}),
      ...(res.results !== undefined ? { results: res.results } : {})
    },
    res.status,
    headers
  );
}

/**
 * Barrido automático invocado por pg_cron + pg_net: selecciona empresas con solicitudes
 * listas (next_retry_at <= now()) y ejecuta verifica-descarga respetando backoff progresivo.
 */
export async function handleCronSweep(
  supabase: SupabaseClient,
  maxCompanies: number,
  headers: Record<string, string>
): Promise<Response> {
  const res = await sweepDueSatCompanies(supabase, maxCompanies);
  if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status, headers);
  return jsonResponse({ ok: true, sweptCompanies: res.sweptCompanies, summaries: res.summaries }, res.status, headers);
}
