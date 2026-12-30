import { redactValue, sanitizeTelemetryText } from './telemetry-redaction.ts';

export { sanitizeTelemetryText };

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

export function sanitizeTelemetryValue(value: unknown, depth = 0): unknown {
  return redactValue(value, depth, input => sanitizeTelemetryText(String(input)));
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
