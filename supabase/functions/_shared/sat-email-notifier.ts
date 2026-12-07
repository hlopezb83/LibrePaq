/**
 * Notificador transaccional por correo vía Resend al concluir descargas masivas SAT.
 * Compatible con Deno (Supabase Edge Functions) y Bun (GitHub Actions / scripts).
 */

export interface SatDownloadNotifyParams {
  requestId: string;
  companyId: string;
  tipoSolicitud?: string | null;
  fechaInicial?: string | null;
  fechaFinal?: string | null;
  estadoSolicitud: 'TERMINADA' | 'PARCIAL';
  cfdisDescargados: number;
  mensajeSat?: string | null;
}

export interface SatDownloadNotifyResult {
  sent: boolean;
  reason?: string;
}

interface SupabaseQueryResult<T> {
  data: T | null;
  error: { message?: string } | null;
}

export interface MinimalSupabaseAdmin {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<SupabaseQueryResult<Record<string, unknown>>>;
      };
    };
    update: (vals: Record<string, unknown>) => {
      eq: (col: string, val: string) => {
        is: (col2: string, val2: null) => {
          select: (cols: string) => Promise<SupabaseQueryResult<Array<Record<string, unknown>>>>;
        };
      } & Promise<SupabaseQueryResult<unknown>>;
    };
  };
  auth: {
    admin: {
      getUserById: (uid: string) => Promise<{
        data: { user?: { email?: string | null } | null } | null;
        error: { message?: string } | null;
      }>;
    };
  };
}

function readEnv(key: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env;
  if (denoEnv?.get) {
    return (denoEnv.get(key) || '').trim();
  }
  if (typeof process !== 'undefined' && process.env) {
    return (process.env[key] || '').trim();
  }
  return '';
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatXmlCountLabel(count: number): string {
  return count === 1 ? '1 XML' : `${count} XMLs`;
}

function formatTipoLabel(tipo?: string | null): string {
  const clean = (tipo || 'AMBOS').trim().toUpperCase();
  if (clean === 'RECIBIDOS') return 'Recibidos (Gastos)';
  if (clean === 'EMITIDOS') return 'Emitidos (Ingresos)';
  if (clean === 'AMBOS') return 'Emitidos y Recibidos';
  return clean;
}

function formatEstadoLabel(estado: 'TERMINADA' | 'PARCIAL'): string {
  return estado === 'PARCIAL' ? 'Parcial' : 'Completada';
}

export interface EmailRenderParams {
  companyName: string;
  companyRfc: string;
  tipoSolicitud?: string | null;
  fechaInicial?: string | null;
  fechaFinal?: string | null;
  estadoSolicitud: 'TERMINADA' | 'PARCIAL';
  cfdisDescargados: number;
  mensajeSat?: string | null;
  appBaseUrl?: string;
}

export function buildSatDownloadReadyEmailText(params: EmailRenderParams): string {
  const count = Math.max(0, Number(params.cfdisDescargados) || 0);
  const xmlLabel = formatXmlCountLabel(count);
  const tipo = formatTipoLabel(params.tipoSolicitud);
  const estado = formatEstadoLabel(params.estadoSolicitud);
  const periodo =
    params.fechaInicial && params.fechaFinal ? `${params.fechaInicial} al ${params.fechaFinal}` : 'Periodo solicitado';
  const appUrl = (params.appBaseUrl || 'https://librepaq.com').replace(/\/+$/, '');
  const vaultUrl = `${appUrl}/add`;
  const lines = [
    params.estadoSolicitud === 'PARCIAL'
      ? `Descarga SAT parcial: ${xmlLabel} integrados en tu Bóveda ADD`
      : `¡Descarga SAT lista! ${xmlLabel} integrados en tu Bóveda ADD`,
    '',
    `Empresa: ${params.companyName || 'Tu Empresa'} (${params.companyRfc || 'Sin RFC'})`,
    `Comprobantes integrados: ${count}`,
    `Tipo de solicitud: ${tipo}`,
    `Rango consultado: ${periodo}`,
    `Estado: ${estado}`
  ];
  if (params.mensajeSat) lines.push('', params.mensajeSat);
  lines.push('', `Ver XMLs en Bóveda ADD: ${vaultUrl}`);
  return lines.join('\n');
}

export function buildSatDownloadReadyEmailHtml(params: EmailRenderParams): string {
  const companyName = escapeHtml(params.companyName || 'Tu Empresa');
  const companyRfc = escapeHtml(params.companyRfc || '');
  const tipo = escapeHtml(formatTipoLabel(params.tipoSolicitud));
  const estadoLabel = escapeHtml(formatEstadoLabel(params.estadoSolicitud));
  const periodo =
    params.fechaInicial && params.fechaFinal
      ? `${escapeHtml(params.fechaInicial)} al ${escapeHtml(params.fechaFinal)}`
      : 'Periodo solicitado';
  const count = Math.max(0, Number(params.cfdisDescargados) || 0);
  const xmlLabel = formatXmlCountLabel(count);
  const isPartial = params.estadoSolicitud === 'PARCIAL';
  const headline = isPartial
    ? `Descarga SAT parcial: ${xmlLabel} integrados`
    : `¡Descarga SAT lista! ${xmlLabel} en tu Bóveda ADD`;
  const preheader = escapeHtml(
    `${xmlLabel} listos para ${params.companyRfc || params.companyName || 'tu empresa'}. Ábrelos en tu Bóveda ADD.`
  );
  const appUrl = (params.appBaseUrl || 'https://librepaq.com').replace(/\/+$/, '');
  const vaultUrl = `${appUrl}/add`;
  const detailNote = params.mensajeSat
    ? `<p style="margin:12px 0 0;font-size:13px;line-height:1.5;color:#475569;">${escapeHtml(params.mensajeSat)}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="es-MX"><body style="margin:0;padding:24px;background:#f3f5f8;font-family:Inter,system-ui,-apple-system,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;">
    <tr><td style="background:#0a1120;padding:18px 24px;color:#ffffff;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
        <td align="left" style="color:#ffffff;"><strong style="font-size:16px;letter-spacing:-0.01em;">LibrePaq <span style="color:#38bdf8;">Pro</span></strong></td>
        <td align="right" style="font-size:12px;color:#cbd5e1;">Bóveda Digital SAT</td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:24px;">
      <h1 style="margin:0 0 8px;font-size:18px;line-height:1.3;color:#0f172a;">${headline}</h1>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#334155;">
        El SAT concluyó el procesamiento de tu solicitud para <strong>${companyName}</strong> (${companyRfc}).
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:13px;color:#334155;">
        <tr><td><strong>Comprobantes integrados</strong></td><td align="right"><strong>${count}</strong></td></tr>
        <tr><td><strong>Tipo de solicitud</strong></td><td align="right">${tipo}</td></tr>
        <tr><td><strong>Rango consultado</strong></td><td align="right">${periodo}</td></tr>
        <tr><td><strong>Estado</strong></td><td align="right">${estadoLabel}</td></tr>
      </table>
      ${detailNote}
      <div style="margin-top:22px;">
        <a href="${vaultUrl}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 20px;border-radius:10px;">
          Abrir Bóveda ADD
        </a>
      </div>
      <p style="margin:14px 0 0;font-size:12px;line-height:1.4;color:#475569;word-break:break-all;">
        Si el botón no abre, copia este enlace: <a href="${vaultUrl}" style="color:#1d4ed8;text-decoration:underline;">${vaultUrl}</a>
      </p>
    </td></tr>
    <tr><td style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#475569;">
      Notificación automática de LibrePaq Pro • ${appUrl}
    </td></tr>
  </table>
</body></html>`;
}

export async function notifySatDownloadCompleted(
  supabase: MinimalSupabaseAdmin,
  params: SatDownloadNotifyParams,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = fetch
): Promise<SatDownloadNotifyResult> {
  const apiKey = readEnv('RESEND_API_KEY');
  if (!apiKey) return { sent: false, reason: 'missing_api_key' };
  if (params.cfdisDescargados <= 0) return { sent: false, reason: 'no_cfdis' };

  const nowIso = new Date().toISOString();
  const claimRes = await supabase
    .from('sat_download_requests')
    .update({ notified_at: nowIso })
    .eq('id', params.requestId)
    .is('notified_at', null)
    .select('id');

  if (claimRes.error || !claimRes.data || claimRes.data.length === 0) {
    return { sent: false, reason: 'already_notified' };
  }

  const rollbackClaim = async () => {
    try {
      await supabase.from('sat_download_requests').update({ notified_at: null }).eq('id', params.requestId);
    } catch {
      /* ignore rollback error */
    }
  };

  try {
    const compRes = await supabase
      .from('companies')
      .select('name, rfc, user_id')
      .eq('id', params.companyId)
      .maybeSingle();

    const userId = String(compRes.data?.user_id || '').trim();
    if (!userId) {
      await rollbackClaim();
      return { sent: false, reason: 'missing_owner' };
    }

    const userRes = await supabase.auth.admin.getUserById(userId);
    const toEmail = (userRes.data?.user?.email || '').trim();
    if (!toEmail) {
      await rollbackClaim();
      return { sent: false, reason: 'missing_email' };
    }

    const fromEmail = readEnv('RESEND_FROM_EMAIL') || 'LibrePaq Pro <notificaciones@librepaq.com>';
    const appBaseUrl = readEnv('APP_BASE_URL') || 'https://librepaq.com';
    const companyName = String(compRes.data?.name || 'Tu Empresa');
    const companyRfc = String(compRes.data?.rfc || '');
    const xmlLabel = formatXmlCountLabel(Math.max(0, Number(params.cfdisDescargados) || 0));
    const subject =
      params.estadoSolicitud === 'PARCIAL'
        ? `Descarga SAT parcial (${xmlLabel}) — ${companyRfc || companyName}`
        : `¡Listos ${xmlLabel} del SAT! — ${companyRfc || companyName}`;

    const renderParams: EmailRenderParams = {
      companyName,
      companyRfc,
      tipoSolicitud: params.tipoSolicitud,
      fechaInicial: params.fechaInicial,
      fechaFinal: params.fechaFinal,
      estadoSolicitud: params.estadoSolicitud,
      cfdisDescargados: params.cfdisDescargados,
      mensajeSat: params.mensajeSat,
      appBaseUrl
    };

    const resp = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject,
        html: buildSatDownloadReadyEmailHtml(renderParams),
        text: buildSatDownloadReadyEmailText(renderParams)
      }),
      signal: AbortSignal.timeout(6000)
    });

    if (!resp.ok) {
      await rollbackClaim();
      return { sent: false, reason: `resend_http_${resp.status}` };
    }

    return { sent: true };
  } catch {
    await rollbackClaim();
    return { sent: false, reason: 'network_error' };
  }
}
