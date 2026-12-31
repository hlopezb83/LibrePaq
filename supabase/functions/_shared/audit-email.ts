const EMAIL_RE = /([a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]*)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

export function maskEmailValue(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const dotIdx = domain.indexOf('.');
  const maskedDomain = dotIdx > 0 ? `${domain[0]}***${domain.slice(dotIdx)}` : '***';
  return `${local[0]}***@${maskedDomain}`;
}

export function maskEmailsInMetadata(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(EMAIL_RE, (match) => maskEmailValue(match));
  if (Array.isArray(value)) return value.map(maskEmailsInMetadata);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = typeof v === 'string' && /email|correo/i.test(k) && v.includes('@')
        ? maskEmailValue(v)
        : maskEmailsInMetadata(v);
    }
    return out;
  }
  return value;
}
