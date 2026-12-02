/**
 * Supabase Edge Function: sat-status-verify
 * Verificación en vivo de vigencia CFDI 4.0 ante el SAT (ConsultaCFDIService.svc)
 * y cruce contra lista negra EFOS 69-B (public.sat_efos_69b + third_parties).
 *
 * Configurada con verify_jwt: false (--no-verify-jwt); valida manualmente el Bearer JWT
 * con supabase.auth.getUser(token) y autoriza acceso por companyId o rol superadmin.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  authenticateActiveUser,
  authorizeCompanyRole,
  corsHeaders,
  jsonResponse
} from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import {
  handleCheck69B,
  handleUpsert69BBatch,
  handleVerifyBatch,
  type Check69BPayload,
  type SatStatusVerifyPayload,
  type Upsert69BBatchPayload,
  type VerifyBatchPayload
} from './handlers.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('sat-status-verify', req);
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
    const res = await (async (): Promise<Response> => {
      const auth = await authenticateActiveUser(req, supabase);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status, headers);
      }

      let payload: SatStatusVerifyPayload;
      try {
        payload = (await req.json()) as SatStatusVerifyPayload;
      } catch {
        return jsonResponse({ ok: false, error: 'Cuerpo JSON inválido' }, 400, headers);
      }

      action = payload.action || 'VERIFY_BATCH';
      if (action !== 'VERIFY_BATCH' && action !== 'CHECK_69B' && action !== 'UPSERT_69B_BATCH') {
        return jsonResponse({ ok: false, error: `Acción '${String(action)}' no reconocida` }, 400, headers);
      }

      if (payload?.companyId !== undefined && typeof payload.companyId !== 'string') {
        return jsonResponse({ ok: false, error: 'companyId inválido' }, 400, headers);
      }
      const normalizedCompanyId = typeof payload?.companyId === 'string' ? payload.companyId.trim() : '';

      if (action === 'VERIFY_BATCH') {
        if (!normalizedCompanyId) {
          return jsonResponse({ ok: false, error: 'companyId es requerido' }, 400, headers);
        }
        const access = await authorizeCompanyRole(supabase, auth, normalizedCompanyId, 'AUXILIAR');
        if (!access.ok) {
          return jsonResponse({ ok: false, error: access.error }, access.status, headers);
        }
        return await handleVerifyBatch(
          supabase,
          { ...(payload as VerifyBatchPayload), companyId: normalizedCompanyId },
          headers
        );
      }

      if (action === 'UPSERT_69B_BATCH') {
        if (auth.platformRole !== 'SUPERADMIN') {
          return jsonResponse(
            { ok: false, error: 'Acceso denegado: se requiere rol SUPERADMIN para actualizar el padrón global 69-B' },
            403,
            headers
          );
        }
        return await handleUpsert69BBatch(supabase, payload as Upsert69BBatchPayload, headers);
      }

      if (normalizedCompanyId.length > 0) {
        const access = await authorizeCompanyRole(supabase, auth, normalizedCompanyId, 'AUXILIAR');
        if (!access.ok) {
          return jsonResponse({ ok: false, error: access.error }, access.status, headers);
        }
      } else if (auth.platformRole === 'SUPPORT_READONLY') {
        return jsonResponse(
          { ok: false, error: 'Acceso denegado: soporte de solo lectura no tiene permisos de operación' },
          403,
          headers
        );
      }

      return await handleCheck69B(
        supabase,
        { ...(payload as Check69BPayload), companyId: normalizedCompanyId || undefined },
        headers
      );
    })();
    telemetry.logComplete(res.status, { action });
    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en sat-status-verify';
    await telemetry.captureException(err, { status: 500, action });
    return jsonResponse({ ok: false, error: message }, 500, headers);
  }
});
