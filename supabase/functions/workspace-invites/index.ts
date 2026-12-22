/**
 * Supabase Edge Function: workspace-invites
 * Gestión multiusuario por despacho (RBAC por empresa) y bitácora contable.
 * Configurada con verify_jwt: false; valida Bearer JWT con supabase.auth.getUser(token).
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import { getCallerContext, type WorkspaceInvitesReqBody } from './helpers.ts';
import { isReadOnlySupport, MUTATING_ACTIONS } from './member-guards.ts';
import { dispatchWorkspaceInvitesAction } from './handlers.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('workspace-invites', req);
  const headers = { ...corsHeaders(req.headers.get('Origin')), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') {
    telemetry.logComplete(405);
    return jsonResponse({ ok: false, error: 'Método no permitido' }, 405, headers);
  }

  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !key) {
    await telemetry.captureException(new Error('Configuración incompleta'), { status: 500 });
    return jsonResponse({ ok: false, error: 'Configuración incompleta' }, 500, headers);
  }
  const supabase = createClient(url, key);
  let action: string | undefined;

  try {
    const res = await (async (): Promise<Response> => {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!token) return jsonResponse({ ok: false, error: 'Authorization Bearer requerido' }, 401, headers);
      const { data: authData, error: authErr } = await supabase.auth.getUser(token);
      if (authErr || !authData?.user) return jsonResponse({ ok: false, error: 'Sesión inválida' }, 401, headers);

      const ctx = await getCallerContext(supabase, authData.user);
      if (ctx.rejected) return jsonResponse({
        ok: false, error: ctx.rejected === 503 ? 'No se pudo verificar el perfil' : 'Se requiere un perfil activo'
      }, ctx.rejected, headers);

      const body = (await req.json().catch(() => ({}))) as WorkspaceInvitesReqBody;
      action = String(body.action || '').trim().toUpperCase();

      if (MUTATING_ACTIONS.has(action) && isReadOnlySupport(ctx)) {
        return jsonResponse({ ok: false, error: 'Soporte de solo lectura no puede modificar el despacho' }, 403, headers);
      }

      return await dispatchWorkspaceInvitesAction({
        supabase,
        ctx,
        action,
        body,
        emailConfirmedAt: authData.user.email_confirmed_at,
        headers
      });
    })();
    telemetry.logComplete(res.status, { action });
    return res;
  } catch (err: unknown) {
    await telemetry.captureException(err, { status: 500, action });
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'Error interno' }, 500, headers);
  }
});
