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

interface FielDueRow {
  company_id: string;
  rfc_titular?: string | null;
  nombre_titular?: string | null;
  valid_to?: string | null;
  auto_sync_frequency?: SatAutoSyncFrequency | null;
  last_auto_sync_end_date?: string | null;
  auto_sync_consecutive_errors?: number | null;
}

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
    .limit(limit);

  if (error) {
    return { ok: false, status: 500, error: error.message || 'Error al consultar empresas programadas.' };
  }

  const dueRows = ((rows || []) as FielDueRow[]).filter(
    (r) => r.valid_to && new Date(r.valid_to).getTime() > Date.now()
  );

  let enqueued = 0;
  let skipped = 0;
  let paused = 0;

  for (const row of dueRows) {
    const freq: SatAutoSyncFrequency =
      row.auto_sync_frequency === 'BIWEEKLY' || row.auto_sync_frequency === 'DAILY'
        ? row.auto_sync_frequency
        : 'WEEKLY';
    const window = computeNonOverlappingSatWindow(row.last_auto_sync_end_date, todayMxIso, freq);
    const nextRunAt = computeNextAutoSyncAt(nowIso, freq);

    if (!window) {
      skipped++;
      await supabase
        .from('fiel_credentials')
        .update({ next_auto_sync_at: nextRunAt })
        .eq('company_id', row.company_id);
      continue;
    }

    let okCount = 0;
    let lastErr = '';
    for (const tipoSolicitud of ['RECIBIDOS', 'EMITIDOS'] as const) {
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

    if (okCount > 0) {
      enqueued++;
      await supabase
        .from('fiel_credentials')
        .update({
          last_auto_sync_end_date: window.endDate,
          last_auto_sync_at: nowIso,
          next_auto_sync_at: nextRunAt,
          auto_sync_consecutive_errors: 0,
          auto_sync_paused_reason: null
        })
        .eq('company_id', row.company_id);
    } else {
      const nextErrs = (Number(row.auto_sync_consecutive_errors) || 0) + 1;
      const shouldPause = nextErrs >= 3;
      if (shouldPause) paused++;
      await supabase
        .from('fiel_credentials')
        .update({
          auto_sync_consecutive_errors: nextErrs,
          auto_sync_enabled: shouldPause ? false : true,
          auto_sync_paused_reason: shouldPause ? (lastErr || 'Pausado automáticamente tras 3 errores consecutivos.') : null,
          next_auto_sync_at: shouldPause ? null : nextRunAt
        })
        .eq('company_id', row.company_id);
    }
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
