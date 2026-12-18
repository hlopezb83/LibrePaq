import { scheduledCompanies } from './query-rows.ts';
import { requestSatDownload } from './solicita-service.ts';
import { jsonResponse, type SupabaseClient } from './sat-client.ts';
import {
  computeNextAutoSyncAt,
  computeNonOverlappingSatWindow,
  getTodayMexicoIso,
  type SatAutoSyncFrequency
} from './auto-sync-pure.ts';

export {
  computeNextAutoSyncAt,
  computeNonOverlappingSatWindow,
  getTodayMexicoIso,
  type SatAutoSyncFrequency
};

export async function handleUpdateAutoSync(
  supabase: SupabaseClient,
  payload: { companyId: string; autoSyncEnabled?: boolean; autoSyncFrequency?: SatAutoSyncFrequency },
  headers: Record<string, string>
): Promise<Response> {
  const enabled = Boolean(payload.autoSyncEnabled);
  const freq: SatAutoSyncFrequency =
    payload.autoSyncFrequency === 'BIWEEKLY' || payload.autoSyncFrequency === 'DAILY'
      ? payload.autoSyncFrequency
      : 'WEEKLY';
  const nowIso = new Date().toISOString();
  const nextAt = enabled ? computeNextAutoSyncAt(nowIso, freq) : null;

  const { data, error } = await supabase
    .from('fiel_credentials')
    .update({
      auto_sync_enabled: enabled,
      auto_sync_frequency: freq,
      next_auto_sync_at: nextAt,
      auto_sync_consecutive_errors: 0,
      auto_sync_paused_reason: null
    })
    .eq('company_id', payload.companyId)
    .select('company_id, auto_sync_enabled, auto_sync_frequency, last_auto_sync_end_date, last_auto_sync_at, next_auto_sync_at, auto_sync_consecutive_errors, auto_sync_paused_reason')
    .maybeSingle();

  if (error) {
    return jsonResponse({ ok: false, error: error.message || 'No se pudo actualizar la programación SAT.' }, 500, headers);
  }
  if (!data) {
    return jsonResponse({ ok: false, error: 'Primero registra tu e.firma antes de activar la descarga automática.' }, 404, headers);
  }

  return jsonResponse({
    ok: true,
    autoSyncEnabled: Boolean(data.auto_sync_enabled),
    autoSyncFrequency: data.auto_sync_frequency,
    lastAutoSyncEndDate: data.last_auto_sync_end_date ?? null,
    lastAutoSyncAt: data.last_auto_sync_at ?? null,
    nextAutoSyncAt: data.next_auto_sync_at ?? null,
    autoSyncConsecutiveErrors: Number(data.auto_sync_consecutive_errors) || 0,
    autoSyncPausedReason: data.auto_sync_paused_reason ?? null
  }, 200, headers);
}

export interface CronEnqueueAutoSyncResult {
  checked: number;
  enqueued: number;
  skipped: number;
  paused: number;
}

export async function runCronEnqueueAutoSync(
  supabase: SupabaseClient,
  maxCompanies = 10
): Promise<{ ok: true; status: 200; data: CronEnqueueAutoSyncResult } | { ok: false; status: 500; error: string }> {
  const nowIso = new Date().toISOString();
  const todayMxIso = getTodayMexicoIso(nowIso);
  const limit = Math.min(25, Math.max(1, Number(maxCompanies) || 10));

  const { data: rows, error } = await supabase
    .from('fiel_credentials')
    .select('company_id, rfc_titular, nombre_titular, valid_to, auto_sync_frequency, last_auto_sync_end_date, auto_sync_consecutive_errors')
    .eq('auto_sync_enabled', true)
    .eq('has_private_key', true)
    .lt('auto_sync_consecutive_errors', 3)
    .or(`next_auto_sync_at.is.null,next_auto_sync_at.lte.${nowIso}`)
    .gt('valid_to', nowIso)
    .order('next_auto_sync_at', { ascending: true, nullsFirst: true })
    .order('company_id')
    .limit(limit);

  if (error) {
    return { ok: false, status: 500, error: error.message || 'Error al consultar empresas programadas.' };
  }

  const dueRows = scheduledCompanies(rows).filter(
    (r) => r.valid_to && new Date(r.valid_to).getTime() > Date.now()
  );

  let enqueued = 0;
  let skipped = 0;
  let paused = 0;

  let failedWrites = 0;
  async function saveSchedule(companyId: string, values: Record<string, unknown>) {
    const { error, count } = await supabase.from('fiel_credentials')
      .update(values, { count: 'exact' }).eq('company_id', companyId);
    if (error || count !== 1) {
      failedWrites++;
      return false;
    }
    return true;
  }

  for (const row of dueRows) {
    const freq: SatAutoSyncFrequency =
      row.auto_sync_frequency === 'BIWEEKLY' || row.auto_sync_frequency === 'DAILY'
        ? row.auto_sync_frequency
        : 'WEEKLY';
    const window = computeNonOverlappingSatWindow(row.last_auto_sync_end_date, todayMxIso, freq);
    const nextRunAt = computeNextAutoSyncAt(nowIso, freq);

    if (!window) {
      if (await saveSchedule(row.company_id, { next_auto_sync_at: nextRunAt })) skipped++;
      continue;
    }

    let okCount = 0;
    let lastErr = '';
    const directions = ['RECIBIDOS', 'EMITIDOS'] as const;
    for (const tipoSolicitud of directions) {
      try {
        const outcome = await requestSatDownload(supabase, {
          action: 'solicita-descarga',
          companyId: row.company_id,
          companyRfc: row.rfc_titular || undefined,
          companyName: row.nombre_titular || undefined,
          tipoSolicitud,
          fechaInicial: window.startDate,
          fechaFinal: window.endDate,
          modoEjecucion: 'SAT_LIVE'
        });
        if (outcome.ok) {
          okCount++;
        } else {
          lastErr = outcome.error || `HTTP ${outcome.status}`;
        }
      } catch (e: unknown) {
        lastErr = e instanceof Error ? e.message : 'Error al solicitar descarga automática';
      }
    }

    if (okCount === directions.length) {
      if (await saveSchedule(row.company_id, {
        last_auto_sync_end_date: window.endDate,
        last_auto_sync_at: nowIso,
        next_auto_sync_at: nextRunAt,
        auto_sync_consecutive_errors: 0,
        auto_sync_paused_reason: null
      })) enqueued++;
    } else {
      const nextErrs = (Number(row.auto_sync_consecutive_errors) || 0) + 1;
      const shouldPause = nextErrs >= 3;
      const saved = await saveSchedule(row.company_id, {
        auto_sync_consecutive_errors: nextErrs,
        auto_sync_enabled: shouldPause ? false : true,
        auto_sync_paused_reason: shouldPause ? (lastErr || 'Pausado automáticamente tras 3 errores consecutivos.') : null,
        next_auto_sync_at: shouldPause ? null : nextRunAt
      });
      if (saved && shouldPause) paused++;
    }
  }

  if (failedWrites) {
    return { ok: false, status: 500, error: `No se pudo guardar la programación de ${failedWrites} empresa(s).` };
  }
  return { ok: true, status: 200, data: { checked: dueRows.length, enqueued, skipped, paused } };
}

export async function handleCronEnqueueAutoSync(
  supabase: SupabaseClient,
  maxCompanies = 10,
  headers: Record<string, string>
): Promise<Response> {
  const outcome = await runCronEnqueueAutoSync(supabase, maxCompanies);
  if (!outcome.ok) return jsonResponse({ ok: false, error: outcome.error }, outcome.status, headers);
  return jsonResponse({ ok: true, ...outcome.data }, 200, headers);
}
