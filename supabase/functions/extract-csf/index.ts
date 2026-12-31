/**
 * Supabase Edge Function: extract-csf
 * Recibe una Constancia de Situación Fiscal (PDF/imagen en Base64) de un usuario autenticado
 * y devuelve los datos fiscales extraídos con Gemini. La GEMINI_API_KEY es un secreto del servidor.
 *
 * Deploy:  bunx supabase functions deploy extract-csf --no-verify-jwt
 * (La verificación de sesión se hace aquí con auth.getUser, compatible con las nuevas API keys.)
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  authenticateActiveUser,
  hasOnlyReadOnlyMemberships,
  jsonResponse
} from '../_shared/admin-edge-auth.ts';
import { documentReplies } from '../_shared/document-replies.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import { extractCsfFields, validateCsfRequest } from './handler.ts';

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('extract-csf', req);
  const { headers, fail, complete } = documentReplies(req, telemetry, 'CSF');

  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return fail('INVALID_INPUT');

  try {
    // 1. Autorización: token JWT de sesión válido del usuario autenticado.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return fail('UNAUTHORIZED');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    if (!supabaseUrl || !anonKey) return fail('UNAUTHORIZED');

    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!serviceRoleKey) return fail('FORBIDDEN', 'Configuración incompleta');
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const auth = await authenticateActiveUser(req, adminClient);
    if (!auth.ok) return fail(auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', auth.error);
    // Ronda 16 P2-03: bloquea SUPPORT_READONLY y usuarios cuyo único acceso es de solo lectura (CLIENTE_LECTURA).
    if (auth.platformRole === 'SUPPORT_READONLY') {
      return fail('FORBIDDEN', 'Acceso denegado: soporte de solo lectura no tiene permisos de operación');
    }
    if (auth.platformRole !== 'SUPERADMIN' && (await hasOnlyReadOnlyMemberships(adminClient, auth.user.id, auth.user.email))) {
      return fail('FORBIDDEN', 'Acceso denegado: tu rol es de solo lectura');
    }

    // 2. Validación de entrada.
    let body: { data?: unknown; mimeType?: unknown };
    try {
      body = await req.json();
    } catch {
      return fail('INVALID_INPUT');
    }
    const invalid = validateCsfRequest(body.data, body.mimeType);
    if (invalid) return fail(invalid);

    // 3. Extracción.
    const result = await extractCsfFields(
      body.data as string,
      body.mimeType as string,
      Deno.env.get('GEMINI_API_KEY')
    );
    return await complete(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en extract-csf';
    await telemetry.captureException(err, { status: 500 });
    return jsonResponse({ ok: false, code: 'AI_UNAVAILABLE', error: message }, 500, headers);
  }
});
