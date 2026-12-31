import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { EdgeTelemetry } from './edge-telemetry.ts';

export const ALLOWED_ORIGINS = new Set([
  'https://librepaq.com',
  'https://www.librepaq.com',
  'https://librepaq-44516.web.app',
  'https://librepaq-44516.firebaseapp.com',
  'http://localhost:3000',
  'http://localhost:5173'
]);

/** Construye los encabezados CORS restringidos a los orígenes permitidos. */
export function corsHeaders(origin: string | null, extraAllowHeaders = ''): Record<string, string> {
  const allowHeaders = extraAllowHeaders
    ? `authorization, x-client-info, apikey, content-type, ${extraAllowHeaders}`
    : 'authorization, x-client-info, apikey, content-type';
  return {
    'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://librepaq.com',
    'Access-Control-Allow-Headers': allowHeaders,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

export function jsonHeaders(req: Request, extraAllowHeaders = '') {
  return { ...corsHeaders(req.headers.get('Origin'), extraAllowHeaders), 'Content-Type': 'application/json' };
}

export function preparePost(req: Request, telemetry: EdgeTelemetry, extraAllowHeaders = '') {
  const headers = jsonHeaders(req, extraAllowHeaders);
  if (req.method === 'POST') return headers;
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  telemetry.logComplete(405);
  return jsonResponse({ ok: false, error: 'Método no permitido' }, 405, headers);
}

/** Serializa una respuesta JSON con código de estado y encabezados CORS. */
export function jsonResponse(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/** Valida un secreto cron en tiempo constante usando timingSafeEqual. */
export function isValidCronSecret(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
