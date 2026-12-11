/**
 * Utilidad compartida para envío de correos transaccionales vía Resend
 * compatible con Deno (Supabase Edge Functions) y Bun (tests/scripts).
 */

export function readRuntimeEnv(key: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env;
  if (denoEnv?.get) {
    return (denoEnv.get(key) || '').trim();
  }
  if (typeof process !== 'undefined' && process.env) {
    return (process.env[key] || '').trim();
  }
  return '';
}

export function escapeEmailHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface ResendSendPayload {
  apiKey: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export interface ResendSendResult {
  ok: boolean;
  status?: number;
  reason?: string;
}

export async function sendResendEmail(
  payload: ResendSendPayload,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = fetch
): Promise<ResendSendResult> {
  try {
    const resp = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${payload.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: payload.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        ...(payload.replyTo ? { reply_to: payload.replyTo } : {})
      }),
      signal: AbortSignal.timeout(6000)
    });

    if (!resp.ok) {
      return { ok: false, status: resp.status, reason: `resend_http_${resp.status}` };
    }
    return { ok: true, status: resp.status };
  } catch {
    return { ok: false, reason: 'network_error' };
  }
}
