/**
 * Supabase Edge Function: admin-health-monitor (verify_jwt: false)
 * Ejecuta admin_run_health_scan() por cron (x-cron-secret) o disparo manual
 * con JWT administrativo (SUPERADMIN | SUPPORT_READONLY | BILLING_OPS)
 * y envía webhook best-effort cuando existen alertas críticas abiertas.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  type PlatformRole,
  authenticateAdminRequest,
  corsHeaders,
  jsonResponse
} from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';

interface HealthScanResult {
  scannedAtIso?: string;
  alertsCreated?: number;
  openAlertsCount?: number;
}

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('admin-health-monitor', req);
  const headers = {
    ...corsHeaders(req.headers.get('Origin'), 'x-cron-secret'),
    'Content-Type': 'application/json'
  };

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

  try {
    const cronSecretEnv = (Deno.env.get('CRON_SECRET') || '').trim();
    const cronHeader = (req.headers.get('x-cron-secret') || '').trim();
    const isValidCron = Boolean(cronSecretEnv && cronHeader && cronHeader === cronSecretEnv);
    let actorUser: { id: string; email: string; role: PlatformRole } | null = null;

    if (!isValidCron) {
      const auth = await authenticateAdminRequest(req, supabase, 'Autorización requerida (Bearer JWT o x-cron-secret)');
      if (!auth.ok) {
        telemetry.logComplete(auth.status);
        return jsonResponse({ ok: false, error: auth.error }, auth.status, headers);
      }
      if (auth.role === 'SUPPORT_READONLY') {
        telemetry.logComplete(403);
        return jsonResponse({ ok: false, error: 'Acceso denegado: SUPPORT_READONLY no puede ejecutar escaneos de salud' }, 403, headers);
      }
      actorUser = { id: auth.user.id, email: auth.user.email, role: auth.role };
    }

    const { data: scanData, error: scanErr } = await supabase.rpc('admin_run_health_scan');
    if (scanErr) {
      await telemetry.captureException(new Error(scanErr.message), { status: 500, action: 'RUN_HEALTH_SCAN' });
      return jsonResponse({ ok: false, error: scanErr.message }, 500, headers);
    }

    const result = (scanData ?? {}) as HealthScanResult;
    const scannedAtIso = String(result.scannedAtIso || new Date().toISOString());
    const alertsCreated = Number(result.alertsCreated ?? 0);
    const openAlertsCount = Number(result.openAlertsCount ?? 0);

    if (actorUser) {
      try {
        const { error: auditErr } = await supabase.from('admin_audit_logs').insert({
          id: `audit_${crypto.randomUUID().slice(0, 12)}`,
          actor_user_id: actorUser.id,
          actor_email: actorUser.email,
          action: 'RUN_HEALTH_SCAN',
          target_type: 'platform',
          target_id: null,
          metadata: { actorRole: actorUser.role, scannedAtIso, alertsCreated, openAlertsCount },
          created_at: new Date().toISOString()
        });
        if (auditErr) {
          await telemetry.captureException(new Error(`admin_audit_logs insert failed: ${auditErr.message}`), {
            status: 500,
            action: 'RUN_HEALTH_SCAN',
            code: 'AUDIT_LOG_FAILED'
          });
        }
      } catch (auditEx: unknown) {
        await telemetry.captureException(auditEx, {
          status: 500,
          action: 'RUN_HEALTH_SCAN',
          code: 'AUDIT_LOG_FAILED'
        });
      }
    }

    const webhookUrl = (Deno.env.get('ADMIN_ALERT_WEBHOOK_URL') || '').trim();
    if (webhookUrl && openAlertsCount > 0) {
      const { data: criticalAlerts, error: alertsErr } = await supabase
        .from('platform_alerts')
        .select('id, code, severity, category, title, message, target_type, target_id, detected_at')
        .eq('status', 'open')
        .eq('severity', 'critical')
        .order('detected_at', { ascending: false })
        .limit(20);

      if (alertsErr) {
        await telemetry.captureException(new Error(`platform_alerts query failed: ${alertsErr.message}`), {
          status: 500,
          action: 'RUN_HEALTH_SCAN',
          code: 'ALERT_QUERY_FAILED'
        });
      }

      if (criticalAlerts && criticalAlerts.length > 0) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        try {
          const webhookRes = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: 'librepaq.platform_alerts.critical',
              scannedAtIso,
              alertsCreated,
              openAlertsCount,
              criticalCount: criticalAlerts.length,
              alerts: criticalAlerts
            }),
            signal: controller.signal
          });
          if (!webhookRes.ok) {
            await telemetry.captureException(new Error(`Alert webhook responded HTTP ${webhookRes.status}`), {
              status: webhookRes.status,
              action: 'RUN_HEALTH_SCAN',
              code: 'ALERT_WEBHOOK_FAILED'
            });
          }
        } catch (webhookErr: unknown) {
          await telemetry.captureException(webhookErr, {
            status: 502,
            action: 'RUN_HEALTH_SCAN',
            code: 'ALERT_WEBHOOK_FAILED'
          });
        } finally {
          clearTimeout(timeoutId);
        }
      }
    }

    telemetry.logComplete(200, { action: 'RUN_HEALTH_SCAN' });
    return jsonResponse({ ok: true, scannedAtIso, alertsCreated, openAlertsCount }, 200, headers);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en admin-health-monitor';
    await telemetry.captureException(err, { status: 500, action: 'RUN_HEALTH_SCAN' });
    return jsonResponse({ ok: false, error: message }, 500, headers);
  }
});
