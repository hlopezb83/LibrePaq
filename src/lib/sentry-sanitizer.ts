import type { Breadcrumb, ErrorEvent } from '@sentry/react';

const SENSITIVE_KEY_RE =
  /(password|passphrase|secret|token|apikey|api_?key|authorization|cookie|private_?key|pem|fiel|cer_?pem|key_?pem|xml|cfdi|rfc|curp|email|correo|salario|sueldo|nss|clabe|cuenta_?bancaria)/i;

const SENSITIVE_HEADER_RE = /^(authorization|cookie|set-cookie|x-api-key|apikey|x-supabase-api-version|x-client-info)$/i;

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

export function sanitizeSentryString(input: string): string {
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
  if (typeof value === 'string') return sanitizeSentryString(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeSentryValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = sanitizeSentryValue(entry, depth + 1);
      }
    }
    return out;
  }
  return String(value);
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
    if (PEM_RE.test(next.message) || XML_CFDI_BLOCK_RE.test(next.message)) {
      PEM_RE.lastIndex = 0;
      XML_CFDI_BLOCK_RE.lastIndex = 0;
      return null;
    }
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
