import { escapeEmailHtml } from '../_shared/resend-mailer.ts';

export const ONBOARDING_SUPPORT_WHATSAPP = '528116362252';

export interface OnboardingFollowupEmailParams {
  fullName?: string | null;
  email: string;
  appBaseUrl?: string;
}

export function buildOnboardingFollowupWhatsAppUrl(params: {
  email: string;
  fullName?: string | null;
}): string {
  const nameHint = (params.fullName || '').trim();
  const label = nameHint ? `${nameHint} (${params.email})` : params.email;
  const msg = `Hola Héctor, soy ${label}. Me registré en LibrePaq Pro y me gustaría ayuda para dar de alta mi primera empresa.`;
  return `https://wa.me/${ONBOARDING_SUPPORT_WHATSAPP}?text=${encodeURIComponent(msg)}`;
}

export function buildOnboardingFollowupEmailText(params: OnboardingFollowupEmailParams): string {
  const firstName = (params.fullName || '').trim().split(/\s+/)[0] || 'hola';
  const waUrl = buildOnboardingFollowupWhatsAppUrl(params);
  const appUrl = (params.appBaseUrl || 'https://librepaq.com').replace(/\/$/, '');

  return [
    `Hola ${firstName},`,
    '',
    'Soy Héctor de LibrePaq Pro. Vi que abriste tu cuenta recientemente, pero todavía no cargas tu primera empresa.',
    '',
    '¿Te atoraste importando tu catálogo desde CONTPAQi®, subiendo XMLs o configurando tu RFC?',
    'Si quieres te ayudo personalmente en 5 minutos por WhatsApp para dejar tu primer despacho trabajando hoy:',
    '',
    `Escribir por WhatsApp: ${waUrl}`,
    `Entrar a mi despacho: ${appUrl}`,
    '',
    'También puedes responder directamente a este correo y lo revisamos juntos.',
    '',
    'Saludos,',
    'Héctor — LibrePaq Pro'
  ].join('\n');
}

export function buildOnboardingFollowupEmailHtml(params: OnboardingFollowupEmailParams): string {
  const firstName = escapeEmailHtml((params.fullName || '').trim().split(/\s+/)[0] || 'hola');
  const waUrl = buildOnboardingFollowupWhatsAppUrl(params);
  const appUrl = (params.appBaseUrl || 'https://librepaq.com').replace(/\/$/, '');

  return `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #f1f5f9;">
          <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1d4ed8;">LibrePaq Pro</p>
          <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#0f172a;">¿Te ayudo a cargar tu primera empresa?</h1>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;font-size:14px;line-height:1.65;color:#334155;">
          <p style="margin:0 0 14px;">Hola <strong>${firstName}</strong>,</p>
          <p style="margin:0 0 14px;">Soy Héctor de LibrePaq Pro. Vi que creaste tu cuenta hace poco, pero todavía no tienes ninguna empresa registrada en tu despacho.</p>
          <p style="margin:0 0 20px;">Si tuviste alguna duda cargando tu RFC, tu catálogo desde <strong>CONTPAQi®</strong> o tus XMLs CFDI 4.0, escríbeme directo por WhatsApp y te apoyo en 5 minutos:</p>
          <p style="margin:0 0 20px;">
            <a href="${escapeEmailHtml(waUrl)}" style="display:inline-block;padding:12px 20px;background:#047857;color:#ffffff;text-decoration:none;font-weight:700;border-radius:8px;">
              Recibir ayuda por WhatsApp →
            </a>
          </p>
          <p style="margin:0 0 16px;font-size:13px;color:#475569;">
            O entra directo a tu tablero aquí: <a href="${escapeEmailHtml(appUrl)}" style="color:#1d4ed8;">${escapeEmailHtml(appUrl)}</a>
          </p>
          <p style="margin:0;font-size:13px;color:#64748b;">También puedes simplemente responder este correo con tus dudas.<br>— Héctor, LibrePaq Pro</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
