/**
 * Supabase Edge Function: sat-soap-sync
 * Worker oficial para el Web Service de Descarga Masiva del SAT v1.5
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  authenticateActiveUser,
  authorizeCompanyRole,
  corsHeaders
} from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import { jsonResponse, type SatRequestPayload } from './sat-client.ts';
import {
  handleSolicitaDescarga,
  handleStoreFiel,
  handleVerificaDescarga
} from './handlers.ts';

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
    if (action !== 'store-fiel' && action !== 'solicita-descarga' && action !== 'verifica-descarga') {
      telemetry.logComplete(400, { action });
      return jsonResponse({ ok: false, error: `Acción '${String(action)}' no reconocida` }, 400, headers);
    }

    const minRole = action === 'store-fiel' ? 'CONTADOR' : 'AUXILIAR';
    const access = await authorizeCompanyRole(supabase, auth, payload.companyId, minRole);
    if (!access.ok) {
      telemetry.logComplete(access.status, { action });
      return jsonResponse({ ok: false, error: access.error }, access.status, headers);
    }

    const res =
      action === 'store-fiel'
        ? await handleStoreFiel(supabase, payload, headers)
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
