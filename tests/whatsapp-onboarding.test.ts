import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { readText as read } from './codigo-proyecto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import * as auth from '../src/context/AuthContext';
import { AjustesWhatsAppCard } from '../src/views/ajustes/AjustesWhatsAppCard';
import { render, screenState } from './fiscal-bancos-render';
import { AuthProvider } from '../src/context/AuthContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { WhatsAppOnboardingModal } from '../src/components/onboarding/WhatsAppOnboardingModal';
import { SuperAdminUsersTab } from '../src/views/admin/SuperAdminUsersTab';
import { AdminUserWhatsAppAction } from '../src/views/admin/AdminUserWhatsAppAction';
import {
  buildAdminUserWhatsAppUrl,
  buildInboundSupportWhatsAppUrl,
  formatWhatsAppPhoneDisplay,
  LIBREPAQ_SUPPORT_WHATSAPP,
  normalizeWhatsAppPhone,
  splitWhatsAppPhoneForInput
} from '../src/shared/phone-utils';
import {
  buildOnboardingFollowupEmailHtml,
  buildOnboardingFollowupEmailText,
  buildOnboardingFollowupWhatsAppUrl
} from '../supabase/functions/onboarding-followup/email-template';
import {
  runOnboardingFollowupSweep,
  type FollowupCandidateRow,
  type OnboardingFollowupSupabaseClient
} from '../supabase/functions/onboarding-followup/service';

describe('WhatsApp Onboarding, SuperAdmin 1-click & Resend Followup', () => {
  const prevResendKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.RESEND_FROM_EMAIL;

  beforeEach(() => {
    process.env.RESEND_API_KEY = 're_test_dummy_key';
    process.env.RESEND_FROM_EMAIL = 'LibrePaq Pro <notificaciones@librepaq.com>';
  });

  afterEach(() => {
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    if (prevFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = prevFrom;
  });

  it('normaliza teléfonos mexicanos (+52 / 521 / 10 dígitos), formatea y genera links wa.me', () => {
    expect(LIBREPAQ_SUPPORT_WHATSAPP).toBe('528116362252');
    expect(normalizeWhatsAppPhone('81 1636 2252', '52')).toBe('528116362252');
    expect(normalizeWhatsAppPhone('+521 811-636-2252', '52')).toBe('528116362252');
    expect(normalizeWhatsAppPhone('551234', '52')).toBeNull();
    expect(formatWhatsAppPhoneDisplay('528116362252')).toBe('+52 81 1636 2252');
    expect(splitWhatsAppPhoneForInput('528116362252')).toEqual({
      countryCode: '52',
      localDigits: '8116362252'
    });

    const urlZeroCompanies = buildAdminUserWhatsAppUrl({
      phone: '528112345678',
      fullName: 'María López',
      email: 'maria@despacho.mx',
      companiesCount: 0,
      helpRequested: true
    });
    expect(urlZeroCompanies).toContain('https://wa.me/528112345678?text=');
    expect(decodeURIComponent(urlZeroCompanies)).toContain('todavía no terminas de configurar tu empresa');

    const inbound = buildInboundSupportWhatsAppUrl({
      email: 'cp@ejemplo.mx',
      contextLabel: 'Onboarding post-registro'
    });
    expect(inbound.startsWith('https://wa.me/528116362252?text=')).toBe(true);
  });

  it('Ajustes oculta el teléfono en demo y permite elegir la lada en una cuenta activa', () => {
    const identity = { ...screenState(auth.useAuth), user: { ...auth.GUEST_DEMO_USER, id: 'prueba' } };
    const session = spyOn(auth, 'useOptionalAuth').mockReturnValue({ ...identity, isGuest: true });
    try {
      const card = createElement(AjustesWhatsAppCard);
      expect(render(card)).not.toContain('Lada');
      session.mockReturnValue({ ...identity, isGuest: false });
      const html = render(card);
      expect(html).toContain('value="52" selected="">MX +52</option>');
      for (const label of ['US/CA +1', 'ES +34', 'CO +57']) expect(html).toContain('>' + label + '</option>');
    } finally {
      session.mockRestore();
    }
  });

  it('renderiza WhatsAppOnboardingModal accesible con autocomplete tel-national, Omitir y link wa.me/528116362252', () => {
    const qc = new QueryClient();
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          AuthProvider,
          null,
          createElement(
            ToastProvider,
            null,
            createElement(WhatsAppOnboardingModal, {
              dialogRef: { current: null },
              isOpen: true,
              onClose: () => {}
            })
          )
        )
      )
    );
    expect(html).toContain('Activa tu línea directa por WhatsApp');
    expect(html.toLowerCase()).toContain('autocomplete="tel-national"');
    expect(html).toContain('Omitir por ahora');
    expect(html).toContain('Guardar y continuar');
    expect(html).toContain('https://wa.me/528116362252');
  });

  it('SuperAdminUsersTab y AdminUserWhatsAppAction muestran enlace wa.me y badge Pidió ayuda', () => {
    const actionHtml = renderToStaticMarkup(
      createElement(AdminUserWhatsAppAction, {
        user: {
          id: 'usr_1',
          email: 'carlos@fiscal.mx',
          fullName: 'Carlos Ruiz',
          provider: 'google',
          isSuperAdmin: false,
          createdAt: '2026-12-10T12:00:00Z',
          companiesCount: 0,
          status: 'ACTIVO',
          whatsappPhone: '525512345678',
          whatsappHelpRequested: true
        },
        copiedKey: null,
        onCopyPhone: () => {}
      })
    );
    expect(actionHtml).toContain('https://wa.me/525512345678');
    expect(actionHtml).toContain('+52 55 1234 5678');
    expect(actionHtml).toContain('Pidió ayuda');

    const html = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          UIModalProvider,
          null,
          createElement(SuperAdminUsersTab, {
            users: [
              {
                id: 'usr_2',
                email: 'ana@despacho.mx',
                fullName: 'Ana Torres',
                provider: 'email',
                isSuperAdmin: false,
                createdAt: '2026-12-10T12:00:00Z',
                companiesCount: 0,
                status: 'ACTIVO',
                whatsappPhone: '528111223344',
                whatsappHelpRequested: true
              }
            ],
            total: 1,
            page: 1,
            pageSize: 20,
            totalPages: 1,
            query: { page: 1, pageSize: 20 },
            onQueryChange: () => {},
            isLoading: false
          })
        )
      )
    );
    expect(html).toContain('https://wa.me/528111223344');
    expect(html).toContain('+52 81 1122 3344');
  });

  it('onboarding-followup envía correo Resend con CTA wa.me/528116362252 solo a usuarios con 0 empresas y hace rollback si falla HTTP', async () => {
    const waUrl = buildOnboardingFollowupWhatsAppUrl({
      email: 'nuevo@despacho.mx',
      fullName: 'Luis Pérez'
    });
    expect(waUrl).toContain('https://wa.me/528116362252?text=');
    expect(
      buildOnboardingFollowupEmailText({ email: 'nuevo@despacho.mx', fullName: 'Luis Pérez' })
    ).toContain(waUrl);
    expect(
      buildOnboardingFollowupEmailHtml({ email: 'nuevo@despacho.mx', fullName: 'Luis Pérez' })
    ).toContain('Recibir ayuda por WhatsApp');

    const candidates: FollowupCandidateRow[] = [
      {
        id: 'u_zero',
        email: 'zero@despacho.mx',
        full_name: 'Sofía Méndez',
        status: 'ACTIVO',
        is_superadmin: false,
        onboarding_followup_sent_at: null,
        created_at: '2026-12-11T09:00:00Z'
      },
      {
        id: 'u_has_comp',
        email: 'active@despacho.mx',
        full_name: 'Pedro Garza',
        status: 'ACTIVO',
        is_superadmin: false,
        onboarding_followup_sent_at: null,
        created_at: '2026-12-11T09:30:00Z'
      }
    ];

    const updates: Array<{ id: string; sentAt: string | null }> = [];
    const sentEmails: Array<{ to: string[]; subject: string }> = [];

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'user_profiles') {
          return {
            select: () => ({
              is: () => ({
                eq: () => ({
                  lte: () => ({
                    gte: () => ({
                      order: () => ({
                        limit: async () => ({ data: candidates, error: null })
                      })
                    })
                  })
                })
              })
            }),
            update: (vals: Record<string, unknown>) => ({
              eq: (_col: string, id: string) => ({
                is: () => ({
                  select: async () => {
                    updates.push({ id, sentAt: (vals.onboarding_followup_sent_at as string | null) ?? null });
                    return { data: [{ id }], error: null };
                  }
                }),
                then: (resolve: (v: { error: null }) => void) => {
                  updates.push({ id, sentAt: (vals.onboarding_followup_sent_at as string | null) ?? null });
                  resolve({ error: null });
                }
              })
            })
          };
        }
        return {
          select: () => ({
            in: async () => ({ data: [{ user_id: 'u_has_comp' }], error: null })
          })
        };
      }
    } as unknown as OnboardingFollowupSupabaseClient;

    const okRes = await runOnboardingFollowupSweep(mockSupabase, {
      nowMs: Date.parse('2026-12-11T13:00:00Z'),
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { to: string[]; subject: string };
        sentEmails.push(parsed);
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      }
    });

    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.sent).toBe(1);
      expect(okRes.data.skippedWithCompanies).toBe(1);
      expect(okRes.data.failed).toBe(0);
    }
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toEqual(['zero@despacho.mx']);

    const failRes = await runOnboardingFollowupSweep(mockSupabase, {
      nowMs: Date.parse('2026-12-11T13:00:00Z'),
      fetchImpl: async () => new Response('rate limited', { status: 500 })
    });
    expect(failRes.ok).toBe(true);
    if (failRes.ok) {
      expect(failRes.data.failed).toBe(1);
      expect(updates.some((u) => u.id === 'u_zero' && u.sentAt === null)).toBe(true);
    }
  });

  it('sincroniza migración 20261225000001 con 00_core_tables, 60_summary_and_batch_rpcs y config.toml', () => {
    const migration = read('supabase/migrations/20261225000001_user_whatsapp_onboarding.sql');
    const core = read('supabase/schemas/00_core_tables.sql');
    const rpcs = read('supabase/schemas/60_summary_and_batch_rpcs.sql');
    const config = read('supabase/config.toml');

    expect(migration).toContain('whatsapp_phone');
    expect(migration).toContain('onboarding_followup_sent_at');
    expect(core).toContain('whatsapp_phone TEXT');
    expect(rpcs).toContain('trigger_onboarding_followup_cron');
    expect(rpcs).toContain("'whatsappPhone', u.whatsapp_phone");
    expect(config).toContain('[functions.onboarding-followup]');
  });
});
