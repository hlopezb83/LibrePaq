/**
 * Shared structured logging and privacy-safe Sentry telemetry for Supabase Edge Functions.
 * Zero external imports so `supabase functions deploy` bundles cleanly.
 */

const SENSITIVE_KEY_RE =
  /(password|passphrase|secret|token|apikey|api_?key|authorization|cookie|private_?key|pem|fiel|cer_?pem|key_?pem|xml|cfdi|rfc|curp|email|correo|salario|sueldo|nss|clabe|cuenta_?bancaria)/i;

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi;
const PEM_RE = /-----BEGIN[^-\r\n]*-----[\s\S]*?-----END[^-\r\n]*-----/g;
const XML_CFDI_BLOCK_RE =
  /<(cfdi|tfd|pago20|nomina12|catalogocuentas|BCE|PLZ|AuxiliarCtas|AuxiliarFolios):([A-Za-z0-9_-]+)\b[\s\S]*?<\/\1:\2>/g;
const XML_SAT_TAG_RE =
  /<\/?(?:cfdi|tfd|pago20|nomina12|catalogocuentas|BCE|PLZ|AuxiliarCtas|AuxiliarFolios):[^>]*>|<[^>\n]*(?:Rfc|Certificado|Sello|NoCertificado|Curp|NumSeguridadSocial)=[^>\n]*>/gi;
const CURP_RE = /\b[A-Z]{4}\d{6}[HM][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d\b/gi;
const RFC_RE = /(?<![A-Z0-9Ñ&])[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}(?![A-Z0-9Ñ&])/gi;
const CLABE_RE = /\b\d{18}\b/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const REDACTED = '[REDACTED]';
const MAX_SANITIZE_DEPTH = 4;

function getEnv(key: string): string {
  try {
    const denoObj = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno;
    if (denoObj?.env?.get) {
      return (denoObj.env.get(key) ?? '').trim();
    }
    const procObj = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (procObj?.env) {
      return (procObj.env[key] ?? '').trim();
    }
  } catch {
    // Ignore env access errors
  }
  return '';
}

export function sanitizeTelemetryText(input: string): string {
  if (!input) return input;
  return input
    .replace(PEM_RE, '[REDACTED_PEM]')
    .replace(XML_CFDI_BLOCK_RE, '[REDACTED_XML]')
    .replace(XML_SAT_TAG_RE, '[REDACTED_XML]')
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(BEARER_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(UUID_RE, '[REDACTED_UUID]')
    .replace(CURP_RE, '[REDACTED_CURP]')
    .replace(RFC_RE, '[REDACTED_RFC]')
    .replace(CLABE_RE, '[REDACTED_CLABE]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]');
}

export function sanitizeTelemetryValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return sanitizeTelemetryText(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeTelemetryValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = sanitizeTelemetryValue(entry, depth + 1);
      }
    }
    return out;
  }
  return sanitizeTelemetryText(String(value));
}

export interface ParsedSentryDsn {
  storeUrl: string;
  publicKey: string;
}

export function parseSentryDsn(rawDsn: string): ParsedSentryDsn | null {
  const trimmed = rawDsn.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\/+/, '').split('/')[0];
    if (!publicKey || !projectId || !url.host) return null;
    const basePath = url.pathname.replace(/\/[^/]+$/, '');
    return {
      storeUrl: `${url.protocol}//${url.host}${basePath}/api/${projectId}/store/`,
      publicKey
    };
  } catch {
    return null;
  }
}

export interface EdgeExceptionContext {
  fn: string;
  requestId: string;
  method?: string;
  status?: number;
  durationMs?: number;
  action?: string;
  code?: string;
  extra?: Record<string, unknown>;
  fetchFn?: typeof fetch;
}

export async function captureEdgeException(
  err: unknown,
  ctx: EdgeExceptionContext
): Promise<void> {
  try {
    const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unknown Edge error';
    const errorName = err instanceof Error ? err.name : 'EdgeError';
    const cleanMessage = sanitizeTelemetryText(rawMessage).slice(0, 1000);
    const cleanStack =
      err instanceof Error && typeof err.stack === 'string'
        ? sanitizeTelemetryText(err.stack).slice(0, 2000)
        : undefined;
    const cleanExtra = ctx.extra
      ? (sanitizeTelemetryValue(ctx.extra, 0) as Record<string, unknown>)
      : undefined;

    console.error(
      JSON.stringify({
        level: 'error',
        fn: ctx.fn,
        requestId: ctx.requestId,
        method: ctx.method ?? 'POST',
        status: ctx.status ?? 500,
        durationMs: ctx.durationMs ?? 0,
        ...(ctx.action ? { action: sanitizeTelemetryText(ctx.action) } : {}),
        ...(ctx.code ? { code: sanitizeTelemetryText(ctx.code) } : {}),
        errorName,
        error: cleanMessage
      })
    );

    const dsn = getEnv('EDGE_SENTRY_DSN') || getEnv('SENTRY_DSN');
    const parsedDsn = parseSentryDsn(dsn);
    if (!parsedDsn) return;

    const environment = getEnv('SENTRY_ENVIRONMENT') || 'production';
    const fetchImpl = ctx.fetchFn ?? fetch;
    const payload = {
      event_id: crypto.randomUUID().replace(/-/g, ''),
      timestamp: new Date().toISOString(),
      platform: 'javascript',
      level: 'error',
      environment,
      server_name: 'supabase-edge',
      tags: {
        edge_function: ctx.fn,
        request_id: ctx.requestId,
        ...(ctx.action ? { action: sanitizeTelemetryText(ctx.action) } : {}),
        ...(ctx.code ? { code: sanitizeTelemetryText(ctx.code) } : {})
      },
      exception: {
        values: [
          {
            type: errorName,
            value: cleanMessage
          }
        ]
      },
      extra: {
        status: ctx.status ?? 500,
        durationMs: ctx.durationMs ?? 0,
        ...(cleanStack ? { stack: cleanStack } : {}),
        ...(cleanExtra ?? {})
      }
    };

    await fetchImpl(parsedDsn.storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsedDsn.publicKey}, sentry_client=librepaq-edge/1.0`
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000)
    });
  } catch {
    // Telemetry must never break Edge Function responses
  }
}

export interface EdgeTelemetry {
  requestId: string;
  logComplete: (status: number, meta?: { action?: string; code?: string }) => void;
  captureException: (
    err: unknown,
    ctx?: Omit<EdgeExceptionContext, 'fn' | 'requestId' | 'method' | 'durationMs'>
  ) => Promise<void>;
}

export function createEdgeTelemetry(fnName: string, req: Request): EdgeTelemetry {
  const requestId = crypto.randomUUID().slice(0, 8);
  const startMs = Date.now();
  const method = req.method;

  return {
    requestId,
    logComplete: (status, meta) => {
      try {
        const durationMs = Math.max(0, Date.now() - startMs);
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        const entry = {
          level,
          fn: fnName,
          requestId,
          method,
          status,
          durationMs,
          ...(meta?.action ? { action: sanitizeTelemetryText(meta.action) } : {}),
          ...(meta?.code ? { code: sanitizeTelemetryText(meta.code) } : {})
        };
        if (level === 'error') {
          console.error(JSON.stringify(entry));
        } else {
          console.info(JSON.stringify(entry));
        }
      } catch {
        // Ignore logging failures
      }
    },
    captureException: (err, ctx) =>
      captureEdgeException(err, {
        fn: fnName,
        requestId,
        method,
        durationMs: Math.max(0, Date.now() - startMs),
        ...ctx
      })
  };
}
