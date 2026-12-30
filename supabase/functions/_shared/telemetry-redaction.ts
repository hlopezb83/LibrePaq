export const SENSITIVE_KEY_RE =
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

export const REDACTED = '[REDACTED]';
const MAX_SANITIZE_DEPTH = 4;

export function hasRawDocument(message: string): boolean {
  const found = PEM_RE.test(message) || XML_CFDI_BLOCK_RE.test(message);
  PEM_RE.lastIndex = 0;
  XML_CFDI_BLOCK_RE.lastIndex = 0;
  return found;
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

export function redactValue(value: unknown, depth: number, stringify: (input: unknown) => string): unknown {
  if (typeof value === 'string') return sanitizeTelemetryText(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1, stringify));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactValue(entry, depth + 1, stringify);
      }
    }
    return out;
  }
  return stringify(value);
}
