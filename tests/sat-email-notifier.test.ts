import { afterEach, describe, expect, test } from 'bun:test';
import { getSatTipoSolicitudLabel } from '../src/views/cfdi/sat-soap/satTipoLabels';
import {
  buildSatDownloadReadyEmailHtml,
  buildSatDownloadReadyEmailText,
  notifySatDownloadCompleted,
  type MinimalSupabaseAdmin
} from '../supabase/functions/_shared/sat-email-notifier';

function createMockSupabase(opts: {
  claimHits?: number;
  ownerEmail?: string | null;
  companyName?: string;
  companyRfc?: string;
  regimenFiscal?: string | null;
}) {
  let rollbackCalled = false;
  const supabase: MinimalSupabaseAdmin = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  if (table === 'companies') {
                    return {
                      data: {
                        name: opts.companyName ?? 'Empresa <Demo> & Co',
                        rfc: opts.companyRfc ?? 'CEJ2106158A0',
                        regimen_fiscal: opts.regimenFiscal ?? null,
                        user_id: 'usr_1'
                      },
                      error: null
                    };
                  }
                  return { data: null, error: null };
                }
              };
            }
          };
        },
        update(vals: Record<string, unknown>) {
          return {
            eq() {
              if (vals.notified_at === null) {
                rollbackCalled = true;
              }
              const basePromise = Promise.resolve({ data: null, error: null });
              return Object.assign(basePromise, {
                is() {
                  return {
                    async select() {
                      const hits = opts.claimHits ?? 1;
                      return { data: hits > 0 ? [{ id: 'req_1' }] : [], error: null };
                    }
                  };
                }
              });
            }
          };
        }
      };
    },
    auth: {
      admin: {
        async getUserById() {
          return { data: { user: opts.ownerEmail === null ? null : { email: opts.ownerEmail ?? 'contador@despacho.mx' } }, error: null };
        }
      }
    }
  };
  return { supabase, wasRolledBack: () => rollbackCalled };
}

describe('SAT Email Notifier (Resend)', () => {
  const prevKey = process.env.RESEND_API_KEY;
  afterEach(() => {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
  });

  test('escapa HTML, usa etiquetas humanas, preheader, singular/plural y fallback texto', () => {
    const html = buildSatDownloadReadyEmailHtml({
      companyName: 'A&B <Consultores>',
      companyRfc: 'ABC010101AA1',
      tipoSolicitud: 'AMBOS',
      estadoSolicitud: 'TERMINADA',
      cfdisDescargados: 42,
      fechaInicial: '2026-11-01',
      fechaFinal: '2026-11-30'
    });
    expect(html).toContain('A&amp;B &lt;Consultores&gt;');
    expect(html).toContain('https://librepaq.com/add');
    expect(html).toContain('42 XMLs en tu Bóveda ADD');
    expect(html).toContain('Emitidos y Recibidos');
    expect(html).toContain('Completada');
    expect(html).toContain('42 XMLs listos para ABC010101AA1');

    const singularText = buildSatDownloadReadyEmailText({
      companyName: 'Mi PyME',
      companyRfc: 'CEJ2106158A0',
      tipoSolicitud: 'RECIBIDOS',
      estadoSolicitud: 'PARCIAL',
      cfdisDescargados: 1
    });
    expect(singularText).toContain('1 XML integrados');
    expect(singularText).toContain('Recibidos (Gastos)');
    expect(singularText).toContain('Estado: Parcial');
    expect(singularText).toContain('https://librepaq.com/add');
  });

  test('omite envío limpiamente cuando falta RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY;
    const { supabase } = createMockSupabase({});
    const res = await notifySatDownloadCompleted(supabase, {
      requestId: 'req_1',
      companyId: 'comp_1',
      estadoSolicitud: 'TERMINADA',
      cfdisDescargados: 5
    });
    expect(res).toEqual({ sent: false, reason: 'missing_api_key' });
  });

  test('respeta idempotencia si notified_at ya fue reclamado', async () => {
    process.env.RESEND_API_KEY = 're_test_123';
    const { supabase } = createMockSupabase({ claimHits: 0 });
    const res = await notifySatDownloadCompleted(supabase, {
      requestId: 'req_1',
      companyId: 'comp_1',
      estadoSolicitud: 'TERMINADA',
      cfdisDescargados: 5
    });
    expect(res).toEqual({ sent: false, reason: 'already_notified' });
  });

  test('envía correo vía Resend API y revierte notified_at si Resend responde 500', async () => {
    process.env.RESEND_API_KEY = 're_test_123';
    let capturedAuth = '';
    let capturedTo: string[] = [];
    let capturedText = '';
    const okMock = createMockSupabase({ claimHits: 1 });
    const resOk = await notifySatDownloadCompleted(
      okMock.supabase,
      { requestId: 'req_1', companyId: 'comp_1', estadoSolicitud: 'TERMINADA', cfdisDescargados: 18 },
      async (_url, init) => {
        const headers = init?.headers as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        const body = JSON.parse(String(init?.body || '{}'));
        capturedTo = body.to;
        capturedText = body.text;
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      }
    );
    expect(resOk).toEqual({ sent: true });
    expect(capturedAuth).toBe('Bearer re_test_123');
    expect(capturedTo).toEqual(['contador@despacho.mx']);
    expect(capturedText).toContain('18 XMLs');
    expect(okMock.wasRolledBack()).toBe(false);

    const failMock = createMockSupabase({ claimHits: 1 });
    const resFail = await notifySatDownloadCompleted(
      failMock.supabase,
      { requestId: 'req_2', companyId: 'comp_1', estadoSolicitud: 'PARCIAL', cfdisDescargados: 10 },
      async () => new Response('fail', { status: 500 })
    );
    expect(resFail).toEqual({ sent: false, reason: 'resend_http_500' });
    expect(failMock.wasRolledBack()).toBe(true);
  });

  test('usa etiqueta Recibidos (Nómina y Deducciones) en correos y UI cuando el régimen fiscal es 605', async () => {
    const regimen605 = '605 - Sueldos y Salarios e Ingresos Asimilados a Salarios';
    const html = buildSatDownloadReadyEmailHtml({
      companyName: 'HECTOR DANIEL LOPEZ BENAVIDES',
      companyRfc: 'LOBH831029IX9',
      regimenFiscal: regimen605,
      tipoSolicitud: 'RECIBIDOS',
      estadoSolicitud: 'TERMINADA',
      cfdisDescargados: 6,
      fechaInicial: '2026-01-01',
      fechaFinal: '2026-12-14'
    });
    expect(html).toContain('Recibidos (Nómina y Deducciones)');
    expect(html).not.toContain('Recibidos (Gastos)');

    const text = buildSatDownloadReadyEmailText({
      companyName: 'HECTOR DANIEL LOPEZ BENAVIDES',
      companyRfc: 'LOBH831029IX9',
      regimenFiscal: regimen605,
      tipoSolicitud: 'RECIBIDOS',
      estadoSolicitud: 'TERMINADA',
      cfdisDescargados: 6
    });
    expect(text).toContain('Recibidos (Nómina y Deducciones)');
    expect(text).not.toContain('Recibidos (Gastos)');

    process.env.RESEND_API_KEY = 're_test_605';
    let sentHtml = '';
    const mock605 = createMockSupabase({
      claimHits: 1,
      companyName: 'HECTOR DANIEL LOPEZ BENAVIDES',
      companyRfc: 'LOBH831029IX9',
      regimenFiscal: regimen605
    });
    const res = await notifySatDownloadCompleted(
      mock605.supabase,
      {
        requestId: 'req_605',
        companyId: 'comp_605',
        tipoSolicitud: 'RECIBIDOS',
        estadoSolicitud: 'TERMINADA',
        cfdisDescargados: 6
      },
      async (_url, init) => {
        sentHtml = String(JSON.parse(String(init?.body || '{}')).html || '');
        return new Response(JSON.stringify({ id: 'email_605' }), { status: 200 });
      }
    );
    expect(res).toEqual({ sent: true });
    expect(sentHtml).toContain('Recibidos (Nómina y Deducciones)');
    expect(sentHtml).not.toContain('Recibidos (Gastos)');

    expect(getSatTipoSolicitudLabel('RECIBIDOS', true)).toBe('Recibidos (Nómina y Deducciones)');
    expect(getSatTipoSolicitudLabel('RECIBIDOS', false)).toBe('Recibidas (Gastos)');
  });
});
