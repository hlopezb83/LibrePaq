import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import {
  SAT_TEST_FIEL_RFC,
  parseAndDecryptFiel
} from '../supabase/functions/sat-soap-sync/crypto-helpers';
import {
  applyIngestGuards,
  effectivePeriodFromFecha,
  cdmxMonthStartIso,
  resolveEffectivePeriod
} from '../supabase/functions/sat-soap-sync/ingest-guards';
import { dispatchAdminOpsAction } from '../supabase/functions/admin-ops/handlers';
import { extractCsfWithGemini } from '../src/shared/gemini-csf-extractor';
import { generateTestFielCredentials } from '../src/server/sat-soap';
import { resolveRequestActor } from '../src/server/auth-actor';

type Row = Record<string, unknown>;
interface FakeTables {
  [table: string]: { rows?: Row[]; single?: Row | null; count?: number; failed?: boolean };
}

function fakeSupabase(tables: FakeTables) {
  return {
    from(table: string) {
      const cfg = tables[table] || {};
      const state: { head: boolean } = { head: false };
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit']) {
        builder[m] = (_a?: unknown, opts?: { head?: boolean }) => {
          if (opts?.head) state.head = true;
          return chain();
        };
      }
      builder.maybeSingle = async () => ({ data: cfg.single ?? null, error: cfg.failed ? { message: "offline" } : null });
      builder.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: state.head ? null : cfg.rows ?? [], count: cfg.count ?? 0, error: null });
      return builder;
    }
  } as never;
}

describe('P0-02 e.firma: RFC y envoltorio de prueba', () => {
  const prev = process.env.ALLOW_SAT_TEST_FIEL;
  afterEach(() => {
    if (prev === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
    else process.env.ALLOW_SAT_TEST_FIEL = prev;
  });

  test('rechaza el envoltorio JSON de prueba con RFC real fuera de sandbox', () => {
    delete process.env.ALLOW_SAT_TEST_FIEL;
    const creds = generateTestFielCredentials('ESH2311092R7', 'EMPRESA REAL', 'Passphrase2026!');
    expect(() =>
      parseAndDecryptFiel({ cerBase64: creds.cerBase64, keyBase64: creds.keyBase64, passphrase: 'Passphrase2026!' })
    ).toThrow(/sandbox|demo|pruebas/i);
  });

  test('acepta el RFC demo CEJ2106158A0 sin bandera', () => {
    delete process.env.ALLOW_SAT_TEST_FIEL;
    expect(SAT_TEST_FIEL_RFC).toBe('CEJ2106158A0');
    const creds = generateTestFielCredentials(SAT_TEST_FIEL_RFC, 'DEMO', 'Passphrase2026!');
    const res = parseAndDecryptFiel({
      cerBase64: creds.cerBase64,
      keyBase64: creds.keyBase64,
      passphrase: 'Passphrase2026!'
    });
    expect(res.rfcTitular).toBe('CEJ2106158A0');
  });

  test('handlers/sat-client validan RFC contra companies', () => {
    const fielStore = readFileSync('supabase/functions/sat-soap-sync/fiel-store.ts', 'utf8');
    expect(fielStore).toContain(".from('companies')");
    expect(fielStore).toContain("fielData.rfcTitular || '').trim().toUpperCase() !== companyRfc");
    expect(fielStore).not.toContain('fallbackRfc: payload.companyRfc');
    const client = readFileSync('supabase/functions/sat-soap-sync/sat-client.ts', 'utf8');
    expect(client).toContain('rfcMismatch');
  });
});

describe('P0-03 guardas de ingesta (period_locks + workspace_quotas)', () => {
  test('mes efectivo desde fecha CFDI y arranque de mes CDMX', () => {
    expect(effectivePeriodFromFecha('2026-03-31T23:59:59')).toEqual({ ejercicio: 2026, periodo: 3 });
    expect(effectivePeriodFromFecha('')).toBeNull();
    expect(cdmxMonthStartIso(new Date('2026-04-01T03:00:00Z'))).toBe('2026-03-01T00:00:00-06:00');
  });

  test('un error de organización o cuota detiene la ingesta antes de guardar', async () => {
    for (const missing of ['companies', 'workspace_quotas']) {
      const client = fakeSupabase({ companies: { single: { organization_id: 'w1' } }, [missing]: { failed: true } });
      await expect(applyIngestGuards(client, 'c1', [{ fecha: '2026-03-15' }])).rejects.toThrow('verificar');
    }
  });

  test('omite CFDIs en periodos cerrados', async () => {
    const supabase = fakeSupabase({
      period_locks: { rows: [{ ejercicio: 2026, periodo: 3 }] },
      companies: { single: { organization_id: null } }
    });
    const res = await applyIngestGuards(supabase, 'c1', [
      { fecha: '2026-03-15T10:00:00' },
      { fecha: '2026-04-02T10:00:00' }
    ]);
    expect(res.allowed.length).toBe(1);
    expect(res.skippedLocked).toBe(1);
    expect(res.skippedQuota).toBe(0);
  });

  test('trunca al cupo mensual restante del workspace', async () => {
    const supabase = fakeSupabase({
      period_locks: { rows: [] },
      companies: { single: { organization_id: 'org1' }, rows: [{ id: 'c1' }] },
      workspace_quotas: { single: { max_cfdis_per_month: 5 } },
      cfdi_documents: { count: 3 }
    });
    const res = await applyIngestGuards(supabase, 'c1', [
      { fecha: '2026-04-01T10:00:00' },
      { fecha: '2026-04-02T10:00:00' },
      { fecha: '2026-04-03T10:00:00' },
      { fecha: '2026-04-04T10:00:00' }
    ]);
    expect(res.allowed.length).toBe(2);
    expect(res.skippedQuota).toBe(2);
  });

  test('ingestSatPackage usa applyIngestGuards antes del upsert', () => {
    const ingestSrc = readFileSync('supabase/functions/sat-soap-sync/package-ingest.ts', 'utf8');
    expect(ingestSrc.indexOf('applyIngestGuards(supabase')).toBeLessThan(ingestSrc.indexOf(".upsert(batch"));
  });
});

describe('P2-02 auth-actor exige Bearer con SUPABASE_JWT_SECRET', () => {
  const prevSecret = process.env.SUPABASE_JWT_SECRET;
  afterEach(() => {
    if (prevSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
    else process.env.SUPABASE_JWT_SECRET = prevSecret;
  });

  test('sin Bearer y con secreto: authError y userId nulo aunque venga X-User-Id', async () => {
    process.env.SUPABASE_JWT_SECRET = 'secret-test';
    const app = new Hono();
    let actor: ReturnType<typeof resolveRequestActor> | null = null;
    app.get('/x', (c) => {
      actor = resolveRequestActor(c);
      return c.json({ ok: true });
    });
    await app.request('/x', { headers: { 'X-User-Id': 'attacker' } });
    expect(actor!.userId).toBeNull();
    expect(actor!.authError).toMatch(/Bearer/i);
  });

  test('resolveEffectivePeriod usa America/Mexico_City y fecha_pago en P/N igual que sat-status-verify', () => {
    expect(resolveEffectivePeriod({ fecha: '2026-04-01T02:00:00Z', tipo_comprobante: 'I' })).toEqual({
      ejercicio: 2026,
      periodo: 3
    });
    expect(resolveEffectivePeriod({ fecha: '2026-04-01T00:00:00Z', tipo_comprobante: 'I' })).toEqual({
      ejercicio: 2026,
      periodo: 4
    });
    expect(
      resolveEffectivePeriod({ fecha: '2026-01-10T12:00:00Z', fecha_pago: '2026-02-05', tipo_comprobante: 'P' })
    ).toEqual({ ejercicio: 2026, periodo: 2 });
  });

  test('admin-ops writeAudit falla si admin_audit_logs.insert devuelve error y gemini-csf-extractor usa x-goog-api-key', async () => {
    const mockAdminSb = {
      from: () => ({
        insert: async () => ({ error: { message: 'audit table down' } })
      })
    } as never;
    await expect(
      dispatchAdminOpsAction(
        'RECORD_AUDIT',
        mockAdminSb,
        { userId: 'u1', email: 'admin@test.mx', role: 'SUPERADMIN' },
        { action: 'RECORD_AUDIT', auditAction: 'TEST_OP', targetType: 'platform' },
        {}
      )
    ).rejects.toThrow(/auditoría administrativa/i);

    const prevFetch = globalThis.fetch;
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'gem-secret-key-test';
    const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      seenRequests.push({
        url: String(url),
        headers: (init?.headers ?? {}) as Record<string, string>
      });
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      rfc: 'SLO2204159A1',
                      name: 'SOLUCIONES LOGISTICAS',
                      personType: 'MORAL',
                      codigoPostal: '64000',
                      regimenFiscal: '601'
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    try {
      const csf = await extractCsfWithGemini(new Uint8Array([1, 2, 3]), 'application/pdf');
      expect(csf?.rfc).toBe('SLO2204159A1');
      const geminiReqs = seenRequests.filter((r) => r.url.includes('generativelanguage.googleapis.com'));
      expect(geminiReqs).toHaveLength(1);
      expect(geminiReqs[0]?.url).toContain('/models/gemini-2.5-flash:generateContent');
      expect(geminiReqs[0]?.url).not.toContain('key=');
      expect(geminiReqs[0]?.headers['x-goog-api-key']).toBe('gem-secret-key-test');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
