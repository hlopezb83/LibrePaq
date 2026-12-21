import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  applyIngestGuards,
  resolveEffectivePeriod
} from '../supabase/functions/sat-soap-sync/ingest-guards';
import { resolveCfdiEffectivePeriod } from '../src/lib/supabase/supabase-cfdi';
import {
  formatBatchUploadSummary,
  uploadXmlsInSequentialBatches
} from '../src/views/cfdi/cfdiXmlUploadHelpers';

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

describe('P0-5 sat-soap-sync period lock (tipo P y N)', () => {
  test('resolveEffectivePeriod usa fecha_pago ?? fecha para P y N, y fecha para otros tipos', () => {
    expect(
      resolveEffectivePeriod({
        tipo_comprobante: 'P',
        fecha: '2026-04-05T10:00:00',
        fecha_pago: '2026-03-20'
      })
    ).toEqual({ ejercicio: 2026, periodo: 3 });

    expect(
      resolveEffectivePeriod({
        tipo_comprobante: 'N',
        fecha: '2026-04-02T12:00:00',
        fecha_pago: '2026-03-31'
      })
    ).toEqual({ ejercicio: 2026, periodo: 3 });

    expect(
      resolveEffectivePeriod({
        tipo_comprobante: 'P',
        fecha: '2026-04-05T10:00:00',
        fecha_pago: null
      })
    ).toEqual({ ejercicio: 2026, periodo: 4 });

    expect(
      resolveEffectivePeriod({
        tipo_comprobante: 'P',
        fecha: '2026-04-05T10:00:00',
        fecha_pago: '   '
      })
    ).toEqual({ ejercicio: 2026, periodo: 4 });

    expect(
      resolveEffectivePeriod({
        tipo_comprobante: 'I',
        fecha: '2026-04-05T10:00:00',
        fecha_pago: '2026-03-20'
      })
    ).toEqual({ ejercicio: 2026, periodo: 4 });
  });

  test('applyIngestGuards omite P/N cuya fecha_pago cae en periodo cerrado y permite P/N con fecha_pago abierta', async () => {
    const supabase = fakeSupabase({
      period_locks: { rows: [{ ejercicio: 2026, periodo: 3 }] },
      companies: { single: { organization_id: null } }
    });

    const res = await applyIngestGuards(supabase, 'c1', [
      // P emitido en abril pero pagado en marzo (cerrado) -> omitido
      { tipo_comprobante: 'P', fecha: '2026-04-02T10:00:00', fecha_pago: '2026-03-25' },
      // N timbrado en abril pero pagado en marzo (cerrado) -> omitido
      { tipo_comprobante: 'N', fecha: '2026-04-01T10:00:00', fecha_pago: '2026-03-31' },
      // P emitido en marzo pero pagado en abril (abierto) -> permitido
      { tipo_comprobante: 'P', fecha: '2026-03-31T10:00:00', fecha_pago: '2026-04-05' },
      // I de abril -> permitido
      { tipo_comprobante: 'I', fecha: '2026-04-10T10:00:00', fecha_pago: null }
    ]);

    expect(res.skippedLocked).toBe(2);
    expect(res.allowed.length).toBe(2);
    expect(res.allowed[0]?.fecha_pago).toBe('2026-04-05');
    expect(res.allowed[1]?.tipo_comprobante).toBe('I');
  });
});

describe('P0-6 batchUploadCfdiXmls pre-filter y resumen en UI helpers', () => {

  test('resolveCfdiEffectivePeriod respeta fechaPago para P/N y America/Mexico_City para fecha', () => {
    expect(
      resolveCfdiEffectivePeriod({
        tipoComprobante: 'P',
        fecha: '2026-04-03T10:00:00',
        fechaPago: '2026-03-18'
      })
    ).toEqual({ ejercicio: 2026, periodo: 3 });

    expect(
      resolveCfdiEffectivePeriod({
        tipoComprobante: 'N',
        fecha: '2026-04-01T09:00:00',
        fechaPago: '2026-03-31'
      })
    ).toEqual({ ejercicio: 2026, periodo: 3 });

    // 2026-04-01T03:00:00Z = 2026-03-31 21:00 en America/Mexico_City (UTC-6)
    expect(
      resolveCfdiEffectivePeriod({
        tipoComprobante: 'I',
        fecha: '2026-04-01T03:00:00Z',
        fechaPago: null
      })
    ).toEqual({ ejercicio: 2026, periodo: 3 });

    for (const fecha of ['2026-04-01T00:00:00Z', '2026-04-01T00:00:00.000+00:00']) {
      expect(resolveCfdiEffectivePeriod({ tipoComprobante: 'I', fecha, fechaPago: null }))
        .toEqual({ ejercicio: 2026, periodo: 4 });
    }
    // Fecha SAT sin zona horaria se interpreta directo
    expect(
      resolveCfdiEffectivePeriod({
        tipoComprobante: 'I',
        fecha: '2026-04-01T00:00:00',
        fechaPago: null
      })
    ).toEqual({ ejercicio: 2026, periodo: 4 });
  });

  test('batchUploadCfdiXmls consulta period_locks (is_locked = true) antes de construir toInsert', () => {
    const src = readFileSync('src/lib/supabase/supabase-cfdi.ts', 'utf8');
    const lockQueryIdx = src.indexOf(".from('period_locks')");
    const isLockedIdx = src.indexOf(".eq('is_locked', true)");
    const toInsertIdx = src.indexOf('const toInsert = []');
    expect(lockQueryIdx).toBeGreaterThan(-1);
    expect(isLockedIdx).toBeGreaterThan(lockQueryIdx);
    expect(toInsertIdx).toBeGreaterThan(isLockedIdx);
    expect(src).toContain('skippedLocked');
  });

  test('uploadXmlsInSequentialBatches acumula skippedLocked y notifica vía toast', async () => {
    const infoMessages: string[] = [];
    const res = await uploadXmlsInSequentialBatches({
      companyId: 'comp-1',
      xmls: ['<xml1/>', '<xml2/>', '<xml3/>', '<xml4/>'],
      toast: {
        info: (msg: string) => {
          infoMessages.push(msg);
          return '';
        },
        success: () => ''
      },
      onProgress: () => {},
      batchUpload: async () => ({
        uploaded: [],
        skippedDuplicates: 1,
        skippedLocked: 3
      })
    });

    expect(res).toEqual({
      uploadedCount: 0,
      uploadedCfdis: [],
      skippedDuplicates: 1,
      skippedLocked: 3,
      rejectedForeign: 0,
      rejectedErrors: []
    });
    expect(infoMessages.some((m) => m.includes('3') && /cerrado/i.test(m))).toBe(true);
  });

  test('formatBatchUploadSummary incluye duplicados y periodos cerrados cuando son > 0', () => {
    expect(
      formatBatchUploadSummary({
        uploadedCount: 5,
        skippedDuplicates: 2,
        skippedLocked: 3
      })
    ).toBe('Se importaron 5 archivos XML al ADD (2 duplicados omitidos, 3 en periodo cerrado omitidos).');

    expect(
      formatBatchUploadSummary({
        uploadedCount: 4,
        skippedDuplicates: 0,
        skippedLocked: 0
      })
    ).toBe('Se importaron 4 archivos XML al ADD.');
  });
});
