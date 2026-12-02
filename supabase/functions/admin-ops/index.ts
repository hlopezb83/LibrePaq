/**
 * Supabase Edge Function: admin-ops
 * Operaciones privilegiadas del panel SuperAdmin con RBAC granular y auditoría obligatoria.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { authenticateAdminRequest, corsHeaders, jsonResponse } from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import { ACTION_ALLOWED_ROLES, type AdminOpsAction, type AdminOpsRequestBody } from './mappers.ts';
import { dispatchAdminOpsAction } from './handlers.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('admin-ops', req);
  const headers = { ...corsHeaders(req.headers.get('Origin')), 'Content-Type': 'application/json' };

  if (req.method === 'OPTIONS') return new Response('ok', { headers });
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
  let action: AdminOpsAction | undefined;

  try {
    const auth = await authenticateAdminRequest(req, supabase);
    if (!auth.ok) {
      telemetry.logComplete(auth.status);
      return jsonResponse({ ok: false, error: auth.error }, auth.status, headers);
    }

    const body = (await req.json()) as AdminOpsRequestBody;
    action = body.action;
    if (!action) {
      telemetry.logComplete(400);
      return jsonResponse({ ok: false, error: 'action es requerido' }, 400, headers);
    }

    const allowedRoles = ACTION_ALLOWED_ROLES[action];
    if (!allowedRoles) {
      telemetry.logComplete(400, { action });
      return jsonResponse({ ok: false, error: `Acción '${action}' no reconocida` }, 400, headers);
    }
    if (!allowedRoles.has(auth.role)) {
      telemetry.logComplete(403, { action });
      return jsonResponse({ ok: false, error: `Tu rol (${auth.role}) no tiene permiso para ejecutar ${action}` }, 403, headers);
    }

    const res = await dispatchAdminOpsAction(
      action,
      supabase,
      { userId: auth.user.id, email: auth.user.email, role: auth.role },
      body,
      headers
    );
    telemetry.logComplete(res.status, { action });
    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en admin-ops';
    await telemetry.captureException(err, { status: 500, action });
    return jsonResponse({ ok: false, error: message }, 500, headers);
  }
});
