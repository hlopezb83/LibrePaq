import { isJsonRecord } from '../_shared/json-record.ts';
/**
 * Supabase Edge Function: onboarding-followup
 * Envía seguimiento automático vía Resend (+2h..48h) a cuentas nuevas que siguen con 0 empresas.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  authenticateAdminRequest,
  corsHeaders,
  isValidCronSecret,
  jsonResponse
} from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import {
  runOnboardingFollowupSweep
} from './service.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('onboarding-followup', req);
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
    telemetry.logComplete(500);
    return jsonResponse({ ok: false, error: 'Configuración incompleta de servidor' }, 500, headers);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const cronHeader = req.headers.get('x-sat-cron-secret')?.trim() || '';

  if (cronHeader) {
    const expectedSecret = (Deno.env.get('SAT_CRON_SECRET') || '').trim();
    if (!isValidCronSecret(cronHeader, expectedSecret)) {
      telemetry.logComplete(401);
      return jsonResponse({ ok: false, error: 'Cron secret inválido' }, 401, headers);
    }
  } else {
    const adminAuth = await authenticateAdminRequest(req, supabase);
    if (!adminAuth.ok || adminAuth.role !== 'SUPERADMIN') {
      telemetry.logComplete(adminAuth.ok ? 403 : adminAuth.status);
      return jsonResponse(
        { ok: false, error: adminAuth.ok ? 'Solo SuperAdmin autorizado' : adminAuth.error },
        adminAuth.ok ? 403 : adminAuth.status,
        headers
      );
    }
  }

  const body: unknown = await req.json().catch(() => null);
  const maxUsers = isJsonRecord(body) && typeof body.maxUsers === 'number' ? body.maxUsers : 20;
  const followup = {
    from: (table: string) => ({
      select: (cols: string) => supabase.from(table).select(cols),
      update: (values: Record<string, unknown>) => supabase.from(table).update(values),
    }),
  };
  const result = await runOnboardingFollowupSweep(followup, { maxUsers });

  if (!result.ok) {
    telemetry.logComplete(500);
    return jsonResponse({ ok: false, error: result.error }, 500, headers);
  }

  telemetry.logComplete(200, { action: 'cron-onboarding-followup' });
  return jsonResponse(result.data, 200, headers);
});
