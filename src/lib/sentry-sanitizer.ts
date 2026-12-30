import type { Breadcrumb, ErrorEvent } from '@sentry/react';

import {
  REDACTED, SENSITIVE_KEY_RE, hasRawDocument, redactValue, sanitizeTelemetryText as sanitizeSentryString
} from '../../supabase/functions/_shared/telemetry-redaction';

export { sanitizeSentryString };

const SENSITIVE_HEADER_RE = /^(authorization|cookie|set-cookie|x-api-key|apikey|x-supabase-api-version|x-client-info)$/i;

export function sanitizeSentryUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  const trimmed = rawUrl.trim();
  const isRelative = trimmed.startsWith('/') && !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed, 'https://librepaq.invalid');
    if (isRelative) {
      return sanitizeSentryString(parsed.pathname || '/');
    }
    if (parsed.origin === 'https://librepaq.invalid') {
      return sanitizeSentryString(parsed.pathname || '/');
    }
    return sanitizeSentryString(`${parsed.origin}${parsed.pathname}`);
  } catch {
    const beforeQuery = trimmed.split('?')[0]?.split('#')[0] ?? trimmed;
    return sanitizeSentryString(beforeQuery);
  }
}

export function sanitizeSentryValue(value: unknown, depth = 0): unknown {
  return redactValue(value, depth, String);
}

function sanitizeRecord(
  obj: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!obj) return undefined;
  return sanitizeSentryValue(obj, 0) as Record<string, unknown>;
}

function sanitizeTagRecord(
  tags: Record<string, string | number | boolean | bigint | null | undefined> | undefined
): Record<string, string | number | boolean> | undefined {
  if (!tags) return undefined;
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, val] of Object.entries(tags)) {
    if (val === null || val === undefined) continue;
    if (SENSITIVE_KEY_RE.test(key)) {
      clean[key] = REDACTED;
    } else if (typeof val === 'string') {
      clean[key] = sanitizeSentryString(val);
    } else if (typeof val === 'number' || typeof val === 'boolean') {
      clean[key] = val;
    } else {
      clean[key] = String(val);
    }
  }
  return clean;
}

export function sanitizeSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const next: Breadcrumb = { ...breadcrumb };
  if (typeof next.message === 'string') {
    if (hasRawDocument(next.message)) return null;
    next.message = sanitizeSentryString(next.message);
  }
  if (next.data && typeof next.data === 'object') {
    const cleanData: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(next.data)) {
      if (key === 'url' || key === 'to' || key === 'from') {
        cleanData[key] = typeof val === 'string' ? sanitizeSentryUrl(val) : val;
      } else if (key === 'requestBody' || key === 'responseBody' || key === 'body') {
        continue;
      } else if (SENSITIVE_KEY_RE.test(key)) {
        cleanData[key] = REDACTED;
      } else {
        cleanData[key] = sanitizeSentryValue(val, 1);
      }
    }
    next.data = cleanData;
  }
  return next;
}

export function sanitizeSentryEvent<T extends ErrorEvent>(event: T): T {
  const next: ErrorEvent = { ...event };

  if (typeof next.message === 'string') {
    next.message = sanitizeSentryString(next.message);
  }
  if (next.logentry?.message) {
    next.logentry = {
      ...next.logentry,
      message: sanitizeSentryString(next.logentry.message)
    };
  }
  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: next.exception.values.map((ex) => ({
        ...ex,
        value: typeof ex.value === 'string' ? sanitizeSentryString(ex.value) : ex.value
      }))
    };
  }

  if (next.request) {
    const cleanHeaders: Record<string, string> = {};
    if (next.request.headers) {
      for (const [k, v] of Object.entries(next.request.headers)) {
        if (!SENSITIVE_HEADER_RE.test(k) && typeof v === 'string') {
          cleanHeaders[k] = sanitizeSentryString(v);
        }
      }
    }
    next.request = {
      ...next.request,
      url: typeof next.request.url === 'string' ? sanitizeSentryUrl(next.request.url) : next.request.url,
      headers: cleanHeaders,
      query_string: undefined,
      cookies: undefined,
      data: undefined
    };
  }

  if (next.user) {
    next.user = next.user.id ? { id: String(next.user.id) } : undefined;
  }

  if (next.extra) {
    next.extra = sanitizeRecord(next.extra);
  }
  if (next.contexts) {
    next.contexts = sanitizeRecord(next.contexts as Record<string, unknown>) as ErrorEvent['contexts'];
  }
  if (next.tags) {
    next.tags = sanitizeTagRecord(
      next.tags as Record<string, string | number | boolean | bigint | null | undefined>
    );
  }
  if (Array.isArray(next.breadcrumbs)) {
    next.breadcrumbs = next.breadcrumbs
      .map((b) => sanitizeSentryBreadcrumb(b))
      .filter((b): b is Breadcrumb => b !== null);
  }

  return next as T;
}
