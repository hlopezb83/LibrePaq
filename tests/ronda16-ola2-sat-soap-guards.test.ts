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
  cdmxMonthStartIso
} from '../supabase/functions/sat-soap-sync/ingest-guards';
import { generateTestFielCredentials } from '../src/server/sat-soap';
import { resolveRequestActor } from '../src/server/auth-actor';

type Row = Record<string, unknown>;
interface FakeTables {
  [table: string]: { rows?: Row[]; single?: Row | null; count?: number };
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
      builder.maybeSingle = async () => ({ data: cfg.single ?? null, error: null });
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
    const handlers = readFileSync('supabase/functions/sat-soap-sync/handlers.ts', 'utf8');
    expect(handlers).toContain(".from('companies')");
    expect(handlers).toContain('fielData.rfcTitular || \'\').trim().toUpperCase() !== companyRfc');
    expect(handlers).not.toContain('fallbackRfc: payload.companyRfc');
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
    const handlers = readFileSync('supabase/functions/sat-soap-sync/handlers.ts', 'utf8');
    expect(handlers.indexOf('applyIngestGuards(supabase')).toBeLessThan(handlers.indexOf(".upsert(batch"));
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
});
