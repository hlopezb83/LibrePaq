import { readView } from './vistas-codigo';
import { describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Breadcrumb, ErrorEvent } from '@sentry/react';
import {
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryString,
  sanitizeSentryUrl
} from '../src/lib/sentry-sanitizer';
import { captureAppException, initSentry, isSentryActive } from '../src/lib/sentry';

const ROOT = resolve(import.meta.dir, '..');
const readRepo = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('Sentry — Privacidad Fiscal Estricta y Cableado Seguro', () => {
  test('1. sanitizeSentryString redacta JWT, PEM/FIEL, XML CFDI, CURP, RFC y correos', () => {
    const samplePem =
      '-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIFDjBABgkqhkiG9w0BBQ0wMzAbBgkqhkiG9w0BBQwwDgQI\n-----END ENCRYPTED PRIVATE KEY-----';
    const sampleXml =
      '<cfdi:Comprobante Version="4.0" Certificado="MIIG..." Sello="abc=="><cfdi:Emisor Rfc="AAA010101AAA"/></cfdi:Comprobante>';
    const raw = [
      'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3JfMTIzNCJ9.signature123456',
      samplePem,
      sampleXml,
      'CURP ABCD850101HDFRRL09 RFC EBB2105148K2 correo contador@despacho.mx'
    ].join(' | ');

    const cleaned = sanitizeSentryString(raw);
    expect(cleaned).not.toContain('BEGIN ENCRYPTED PRIVATE KEY');
    expect(cleaned).not.toContain('cfdi:Comprobante');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).not.toContain('ABCD850101HDFRRL09');
    expect(cleaned).not.toContain('EBB2105148K2');
    expect(cleaned).not.toContain('contador@despacho.mx');
    expect(cleaned).toContain('[REDACTED_PEM]');
    expect(cleaned).toContain('[REDACTED_XML]');
    expect(cleaned).toContain('[REDACTED_CURP]');
    expect(cleaned).toContain('[REDACTED_RFC]');
    expect(cleaned).toContain('[REDACTED_EMAIL]');
  });

  test('2. sanitizeSentryUrl elimina query strings, access_token y hash OAuth', () => {
    expect(sanitizeSentryUrl('https://librepaq.com/auth/callback?access_token=secret&rfc=AAA010101AAA#hash')).toBe(
      'https://librepaq.com/auth/callback'
    );
    expect(sanitizeSentryUrl('/fiscal-bancos?tab=CXC_CXP&rfc=BBB010101BBB')).toBe('/fiscal-bancos');
  });

  test('3. sanitizeSentryEvent limpia request.data, headers sensibles, PII de user, extra y tags', () => {
    const dirtyEvent: ErrorEvent = {
      type: undefined,
      message: 'Falla al procesar XML de AAA010101AAA',
      user: {
        id: 'usr_opaque_99',
        email: 'socio@cliente.mx',
        username: 'Socio',
        ip_address: '187.1.2.3'
      },
      request: {
        url: 'https://librepaq.com/api/cfdis?token=abc',
        headers: {
          authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.zzzzzz',
          cookie: 'sb=secret',
          apikey: 'sb_secret_key',
          'content-type': 'application/json'
        },
        query_string: 'rfc=AAA010101AAA',
        cookies: { sb: 'secret' },
        data: { passwordFiel: 'MiClaveSecreta', xmlRaw: '<cfdi:Comprobante/>' }
      },
      extra: {
        rfcEmisor: 'AAA010101AAA',
        fielKeyPem: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        modulo: 'Boveda'
      },
      tags: {
        email: 'otro@cliente.mx',
        route_path: '/add?uuid=123'
      },
      exception: {
        values: [{ type: 'Error', value: 'Token expirado para contador@despacho.mx en EBB2105148K2' }]
      }
    };

    const clean = sanitizeSentryEvent(dirtyEvent);
    expect(clean.user).toEqual({ id: 'usr_opaque_99' });
    expect(clean.request?.data).toBeUndefined();
    expect(clean.request?.cookies).toBeUndefined();
    expect(clean.request?.query_string).toBeUndefined();
    expect(clean.request?.url).toBe('https://librepaq.com/api/cfdis');
    expect(clean.request?.headers).toEqual({ 'content-type': 'application/json' });
    expect(clean.extra?.rfcEmisor).toBe('[REDACTED]');
    expect(clean.extra?.fielKeyPem).toBe('[REDACTED]');
    expect(clean.extra?.modulo).toBe('Boveda');
    expect(clean.tags?.email).toBe('[REDACTED]');
    expect(clean.exception?.values?.[0]?.value).not.toContain('contador@despacho.mx');
    expect(clean.exception?.values?.[0]?.value).not.toContain('EBB2105148K2');
  });

  test('4. sanitizeSentryBreadcrumb descarta payloads XML/PEM y limpia URLs de fetch', () => {
    const xmlCrumb: Breadcrumb = {
      category: 'console',
      message: '<cfdi:Comprobante Version="4.0"><cfdi:Emisor Rfc="AAA010101AAA"/></cfdi:Comprobante>'
    };
    expect(sanitizeSentryBreadcrumb(xmlCrumb)).toBeNull();

    const fetchCrumb: Breadcrumb = {
      category: 'fetch',
      data: {
        url: 'https://librepaq.com/api/companies?rfc=AAA010101AAA',
        requestBody: '{"secret":"123"}',
        status_code: 500
      }
    };
    const cleanFetch = sanitizeSentryBreadcrumb(fetchCrumb);
    expect(cleanFetch?.data?.url).toBe('https://librepaq.com/api/companies');
    expect(cleanFetch?.data?.requestBody).toBeUndefined();
    expect(cleanFetch?.data?.status_code).toBe(500);
  });

  test('5. initSentry/captureAppException son no-op seguro en entorno de test y están conectados en la app', () => {
    expect(initSentry()).toBe(false);
    expect(isSentryActive()).toBe(false);
    expect(() => captureAppException(new Error('test'), { boundary: 'Test' })).not.toThrow();

    const sentrySrc = readRepo('src/lib/sentry.ts');
    const mainSrc = readRepo('src/main.tsx');
    const boundarySrc = readRepo('src/components/AppErrorBoundary.tsx');
    const rootErrSrc = readRepo('src/components/RootErrorFallback.tsx');
    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    const viteSrc = readRepo('vite.config.ts');
    const privacySrc = readRepo('src/views/PrivacyPolicyView.tsx');

    expect(sentrySrc).toContain('userInfo: false');
    expect(sentrySrc).toContain('httpBodies: []');
    expect(sentrySrc).toContain('urlQueryParams: false');
    expect(sentrySrc).toContain('replaysSessionSampleRate: 0');
    expect(sentrySrc).toContain('replaysOnErrorSampleRate: 0');
    expect(sentrySrc).toContain('tanstackRouterBrowserTracingIntegration');
    expect(sentrySrc).toContain("'Failed to fetch'");
    expect(mainSrc).toContain('initSentry(router)');
    expect(mainSrc).toContain('onUncaughtError');
    expect(mainSrc).not.toContain('onCaughtError');
    expect(boundarySrc).toContain('captureAppException');
    expect(rootErrSrc).toContain('captureAppException');
    expect(routerSrc).toContain('<SentryContextSync />');
    expect(viteSrc).toContain('filesToDeleteAfterUpload');
    expect(viteSrc).toContain("vendor-sentry");
    expect(privacySrc).toContain('anonimizada');
  });
});

test('el módulo diferido conserva captura, contexto y trazas sin inicializar el cliente', async () => {
  const sdk = await import('../src/lib/sentry-client');
  expect(Object.keys(sdk).sort()).toEqual([
    'browserTracingIntegration', 'captureException', 'init', 'setTag', 'setUser',
    'tanstackRouterBrowserTracingIntegration', 'withScope'
  ]);
  for (const method of Object.values(sdk)) expect(typeof method).toBe('function');
  expect(isSentryActive()).toBe(false);
});

test('la carga diferida inicializa una sola vez y sin datos personales', async () => {
  const env = await import('../src/lib/sentry-env');
  const sdk = await import('../src/lib/sentry-client');
  const config = spyOn(env, 'resolveSentryEnvConfig').mockReturnValue({
    isProd: true, isTestRuntime: false, dsn: 'mock-invalido', enableInDev: false,
    environment: 'prueba', tracesSampleRate: 0
  });
  const init = spyOn(sdk, 'init').mockReturnValue(undefined);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let start: (() => void) | undefined;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    requestIdleCallback: (callback: () => void) => { start = callback; }
  } });
  try {
    const name = '../src/lib/sentry.ts?prueba-aislada';
    const isolated: typeof import('../src/lib/sentry') = await import(name);
    expect(isolated.initSentry()).toBe(true);
    expect(isolated.initSentry()).toBe(true);
    expect(init).not.toHaveBeenCalled();
    start?.();
    await Bun.sleep(0);
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0]?.[0]).toMatchObject({
      dataCollection: { userInfo: false, cookies: false, httpBodies: [], urlQueryParams: false },
      replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0
    });
    expect(isSentryActive()).toBe(false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
    config.mockRestore();
    init.mockRestore();
  }
});
