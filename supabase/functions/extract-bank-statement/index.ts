/**
 * Supabase Edge Function: extract-bank-statement
 * Recibe un estado de cuenta bancario (PDF en Base64) de un usuario autenticado
 * y devuelve los movimientos normalizados extraídos con Gemini 2.5 Flash.
 *
 * Deploy: bunx supabase functions deploy extract-bank-statement --no-verify-jwt
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { authenticateActiveUser, authorizeCompanyRole } from '../_shared/admin-edge-auth.ts';
import { createEdgeTelemetry } from '../_shared/edge-telemetry.ts';
import {
  extractBankStatementMovements,
  validateBankPdfRequest,
  type BankPdfFailureCode
} from './handler.ts';

const ALLOWED_ORIGINS = new Set([
  'https://librepaq.com',
  'https://www.librepaq.com',
  'https://librepaq-44516.web.app',
  'https://librepaq-44516.firebaseapp.com',
  'http://localhost:3000',
  'http://localhost:5173'
]);

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin':
      origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://librepaq.com',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

const STATUS_BY_CODE: Record<BankPdfFailureCode | 'UNAUTHORIZED' | 'FORBIDDEN', number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  INVALID_INPUT: 400,
  FILE_TOO_LARGE: 413,
  INVALID_DOCUMENT: 422,
  AI_UNAVAILABLE: 503,
  AI_NOT_CONFIGURED: 500
};

Deno.serve(async (req: Request) => {
  const telemetry = createEdgeTelemetry('extract-bank-statement', req);
  const headers = {
    ...corsHeaders(req.headers.get('Origin')),
    'Content-Type': 'application/json'
  };
  const fail = (code: BankPdfFailureCode | 'UNAUTHORIZED' | 'FORBIDDEN', error?: string) => {
    const status = STATUS_BY_CODE[code];
    telemetry.logComplete(status, { code });
    return new Response(JSON.stringify({ ok: false, code, ...(error ? { error } : {}) }), {
      status,
      headers
    });
  };

  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return fail('INVALID_INPUT');

  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return fail('UNAUTHORIZED');

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    if (!supabaseUrl || !anonKey) return fail('UNAUTHORIZED');

    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!serviceRoleKey) return fail('FORBIDDEN', 'Configuración incompleta');
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const auth = await authenticateActiveUser(req, adminClient);
    if (!auth.ok) return fail(auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', auth.error);

    let body: { data?: unknown; mimeType?: unknown; companyId?: unknown };
    try {
      body = await req.json();
    } catch {
      return fail('INVALID_INPUT');
    }

    // Ronda 16 P2-03: exige empresa explícita y rol AUXILIAR o superior (bloquea SUPPORT_READONLY y CLIENTE_LECTURA).
    const companyId = typeof body.companyId === 'string' ? body.companyId.trim() : '';
    if (!companyId) return fail('INVALID_INPUT', 'companyId requerido');
    const authz = await authorizeCompanyRole(adminClient, auth, companyId, 'AUXILIAR');
    if (!authz.ok) return fail('FORBIDDEN', authz.error);

    const invalid = validateBankPdfRequest(body.data, body.mimeType);
    if (invalid) return fail(invalid);

    const result = await extractBankStatementMovements(
      body.data as string,
      body.mimeType as string,
      Deno.env.get('GEMINI_API_KEY')
    );
    if (!result.ok) {
      if (result.code === 'AI_UNAVAILABLE' || result.code === 'AI_NOT_CONFIGURED') {
        await telemetry.captureException(new Error(`Bank PDF extraction failed: ${result.code}`), {
          status: STATUS_BY_CODE[result.code],
          code: result.code
        });
      }
      return fail(result.code);
    }

    telemetry.logComplete(200);
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en extract-bank-statement';
    await telemetry.captureException(err, { status: 500 });
    return new Response(JSON.stringify({ ok: false, code: 'AI_UNAVAILABLE', error: message }), {
      status: 500,
      headers
    });
  }
});
