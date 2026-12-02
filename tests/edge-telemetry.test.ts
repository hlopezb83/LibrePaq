import { afterEach, describe, expect, test } from 'bun:test';
import {
  captureEdgeException,
  createEdgeTelemetry,
  parseSentryDsn,
  sanitizeTelemetryText,
  sanitizeTelemetryValue
} from '../supabase/functions/_shared/edge-telemetry';

describe('Edge Telemetry — Privacidad y Resiliencia (MAY-06)', () => {
  const originalSentryDsn = process.env.SENTRY_DSN;
  const originalEdgeDsn = process.env.EDGE_SENTRY_DSN;

  afterEach(() => {
    if (originalSentryDsn === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = originalSentryDsn;
    if (originalEdgeDsn === undefined) delete process.env.EDGE_SENTRY_DSN;
    else process.env.EDGE_SENTRY_DSN = originalEdgeDsn;
  });

  test('1. sanitizeTelemetryText redacta PEM, XML CFDI/SAT, JWT, Bearer, RFC, CURP, CLABE, UUID y correo', () => {
    const raw = [
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n-----END PRIVATE KEY-----',
      '<cfdi:Comprobante Rfc="AAA010101AAA" Sello="abc"><cfdi:Emisor Rfc="XAXX010101000"/></cfdi:Comprobante>',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sig12345',
      'RFC: XAXX010101000 CURP: ABCD900101HDFRRL09 CLABE: 012180001234567890',
      'UUID: 550e8400-e29b-41d4-a716-446655440000 Email: contador@despacho.mx'
    ].join(' | ');

    const cleaned = sanitizeTelemetryText(raw);
    expect(cleaned).not.toContain('MIIEvQIBADANBgkqhkiG9w0B');
    expect(cleaned).not.toContain('AAA010101AAA');
    expect(cleaned).not.toContain('XAXX010101000');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiIs');
    expect(cleaned).not.toContain('ABCD900101HDFRRL09');
    expect(cleaned).not.toContain('012180001234567890');
    expect(cleaned).not.toContain('550e8400-e29b-41d4-a716-446655440000');
    expect(cleaned).not.toContain('contador@despacho.mx');
    expect(cleaned).toContain('[REDACTED_PEM]');
    expect(cleaned).toContain('[REDACTED_XML]');
    expect(cleaned).toContain('[REDACTED_RFC]');
    expect(cleaned).toContain('[REDACTED_EMAIL]');
  });

  test('2. sanitizeTelemetryValue redacta llaves sensibles (fiel, passphrase, cer_pem, key_pem, xml, token)', () => {
    const clean = sanitizeTelemetryValue({
      action: 'store-fiel',
      passphrase: 'super-secret-password',
      fiel: { cer_pem: 'CERT_DATA', key_pem: 'KEY_DATA' },
      xml: '<cfdi:Comprobante/>',
      token: 'secret-jwt',
      nested: {
        rfc: 'EKU9003173C9',
        safeCount: 42
      }
    }) as Record<string, unknown>;

    expect(clean.action).toBe('store-fiel');
    expect(clean.passphrase).toBe('[REDACTED]');
    expect(clean.fiel).toBe('[REDACTED]');
    expect(clean.xml).toBe('[REDACTED]');
    expect(clean.token).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).rfc).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).safeCount).toBe(42);
  });

  test('3. createEdgeTelemetry registra JSON estructurado sin headers ni body', () => {
    const infoLogs: string[] = [];
    const origInfo = console.info;
    console.info = (msg?: unknown) => {
      infoLogs.push(String(msg));
    };
    try {
      const req = new Request('https://example.supabase.co/functions/v1/sat-soap-sync?secret=123', {
        method: 'POST',
        headers: { Authorization: 'Bearer super-secret-jwt' }
      });
      const telemetry = createEdgeTelemetry('sat-soap-sync', req);
      telemetry.logComplete(200, { action: 'solicita-descarga' });

      expect(infoLogs.length).toBe(1);
      const parsed = JSON.parse(infoLogs[0] ?? '{}') as Record<string, unknown>;
      expect(parsed.level).toBe('info');
      expect(parsed.fn).toBe('sat-soap-sync');
      expect(typeof parsed.requestId).toBe('string');
      expect(parsed.method).toBe('POST');
      expect(parsed.status).toBe(200);
      expect(typeof parsed.durationMs).toBe('number');
      expect(parsed.action).toBe('solicita-descarga');
      expect(infoLogs[0]).not.toContain('super-secret-jwt');
      expect(infoLogs[0]).not.toContain('secret=123');
    } finally {
      console.info = origInfo;
    }
  });

  test('4. captureEdgeException no lanza si DSN no está definido o si fetch falla, y sanitiza payload enviado a Sentry', async () => {
    const errorLogs: string[] = [];
    const origError = console.error;
    console.error = (msg?: unknown) => {
      errorLogs.push(String(msg));
    };

    try {
      delete process.env.SENTRY_DSN;
      delete process.env.EDGE_SENTRY_DSN;

      // Case A: Sin DSN no falla
      await expect(
        captureEdgeException(new Error('Fallo para RFC XAXX010101000'), {
          fn: 'sat-soap-sync',
          requestId: 'req-1'
        })
      ).resolves.toBeUndefined();
      expect(errorLogs[0]).toContain('[REDACTED_RFC]');
      expect(errorLogs[0]).not.toContain('XAXX010101000');

      // Case B: Con DSN y fetch exitoso envía payload sanitizado
      process.env.EDGE_SENTRY_DSN = 'https://abc123@o123.ingest.sentry.io/456789';
      expect(parseSentryDsn(process.env.EDGE_SENTRY_DSN)).toEqual({
        storeUrl: 'https://o123.ingest.sentry.io/api/456789/store/',
        publicKey: 'abc123'
      });

      let sentBody = '';
      await captureEdgeException(new Error('Token Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload123.sig12345'), {
        fn: 'admin-ops',
        requestId: 'req-2',
        action: 'SUSPEND_USER',
        extra: { passphrase: 'secret', okFlag: true },
        fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
          sentBody = String(init?.body ?? '');
          return new Response('{}', { status: 200 });
        }) as unknown as typeof fetch
      });
      expect(sentBody).toContain('[REDACTED_JWT]');
      expect(sentBody).toContain('"passphrase":"[REDACTED]"');
      expect(sentBody).not.toContain('eyJhbGciOiJIUzI1NiIs');

      // Case C: Si fetch rechaza, nunca lanza excepción
      await expect(
        captureEdgeException(new Error('Network down'), {
          fn: 'extract-csf',
          requestId: 'req-3',
          fetchFn: (async () => {
            throw new Error('ECONNREFUSED');
          }) as unknown as typeof fetch
        })
      ).resolves.toBeUndefined();
    } finally {
      console.error = origError;
    }
  });
});
