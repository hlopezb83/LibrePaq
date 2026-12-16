/**
 * Supabase Edge Function: sat-soap-sync
 * Worker oficial para el Web Service de Descarga Masiva del SAT v1.5
 */
import { revalidate } from './watch.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  authenticateActiveUser,
  authorizeCompanyRole,
  corsHeaders,
  isValidCronSecret
} from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import { jsonResponse, type SatRequestPayload } from './sat-client.ts';
import {
  handleCronSweep,
  handleSolicitaDescarga,
  handleStoreFiel,
  handleVerificaDescarga
} from './handlers.ts';
import {
  handleCronEnqueueAutoSync,
  handleUpdateAutoSync
} from './auto-sync-scheduler.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('sat-soap-sync', req);
  const origin = req.headers.get('Origin');
  const headers = { ...corsHeaders(origin), 'Content-Type': 'application/json' };

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers });
  }
  if (req.method !== 'POST') {
    telemetry.logComplete(405);
    return jsonResponse({ ok: false, error: 'Método no permitido' }, 405, headers);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    await telemetry.captureException(new Error('Configuración de servidor incompleta en Edge Function'), { status: 500 });
    return jsonResponse({ ok: false, error: 'Configuración de servidor incompleta en Edge Function' }, 500, headers);
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  let action: string | undefined;

  try {
    const cronHeader = req.headers.get('x-sat-cron-secret')?.trim() || '';
    if (cronHeader) {
      const expectedCronSecret = (Deno.env.get('SAT_CRON_SECRET') || '').trim();
      if (!isValidCronSecret(cronHeader, expectedCronSecret)) {
        telemetry.logComplete(401, { action: 'cron-sweep' });
        return jsonResponse({ ok: false, error: 'Cron secret inválido' }, 401, headers);
      }
      let cronPayload: { action?: string; maxCompanies?: number } = {};
      try {
        cronPayload = (await req.json()) as { action?: string; maxCompanies?: number };
      } catch {
        // Default cron-sweep payload
      }
      if (cronPayload.action === 'cron-revalidate') {
        action = 'cron-revalidate';
        const result = await revalidate(supabase);
        const ok = result.metadata !== 'retry' && !result.retry;
        telemetry.logComplete(ok ? 200 : 503, { action });
        return jsonResponse({ ok, ...result }, ok ? 200 : 503, headers);
      }
      if (cronPayload.action && cronPayload.action !== 'cron-sweep' && cronPayload.action !== 'cron-enqueue-auto-sync') {
        telemetry.logComplete(400, { action: cronPayload.action });
        return jsonResponse({ ok: false, error: 'Acción no permitida con x-sat-cron-secret' }, 400, headers);
      }
      if (cronPayload.action === 'cron-enqueue-auto-sync') {
        action = 'cron-enqueue-auto-sync';
        const res = await handleCronEnqueueAutoSync(supabase, Number(cronPayload.maxCompanies) || 10, headers);
        telemetry.logComplete(res.status, { action });
        return res;
      }
      action = 'cron-sweep';
      const res = await handleCronSweep(supabase, Number(cronPayload.maxCompanies) || 5, headers);
      telemetry.logComplete(res.status, { action });
      return res;
    }

    const auth = await authenticateActiveUser(req, supabase);
    if (!auth.ok) {
      telemetry.logComplete(auth.status);
      return jsonResponse({ ok: false, error: auth.error }, auth.status, headers);
    }

    let payload: SatRequestPayload;
    try {
      payload = (await req.json()) as SatRequestPayload;
    } catch {
      telemetry.logComplete(400);
      return jsonResponse({ ok: false, error: 'Cuerpo JSON inválido' }, 400, headers);
    }

    if (!payload?.companyId || typeof payload.companyId !== 'string') {
      telemetry.logComplete(400);
      return jsonResponse({ ok: false, error: 'companyId es requerido' }, 400, headers);
    }

    action = payload.action || 'solicita-descarga';
    if (
      action !== 'store-fiel' &&
      action !== 'solicita-descarga' &&
      action !== 'verifica-descarga' &&
      action !== 'update-auto-sync'
    ) {
      telemetry.logComplete(400, { action });
      return jsonResponse({ ok: false, error: `Acción '${String(action)}' no reconocida` }, 400, headers);
    }

    const minRole = action === 'store-fiel' || action === 'update-auto-sync' ? 'CONTADOR' : 'AUXILIAR';
    const access = await authorizeCompanyRole(supabase, auth, payload.companyId, minRole);
    if (!access.ok) {
      telemetry.logComplete(access.status, { action });
      return jsonResponse({ ok: false, error: access.error }, access.status, headers);
    }

    const res =
      action === 'store-fiel'
        ? await handleStoreFiel(supabase, payload, headers)
        : action === 'update-auto-sync'
          ? await handleUpdateAutoSync(supabase, payload, headers)
          : action === 'solicita-descarga'
            ? await handleSolicitaDescarga(supabase, payload, headers)
            : await handleVerificaDescarga(supabase, payload, headers);
    telemetry.logComplete(res.status, { action });
    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en worker SAT';
    await telemetry.captureException(err, { status: 500, action });
    return jsonResponse({ ok: false, error: message }, 500, headers);
  }
});
