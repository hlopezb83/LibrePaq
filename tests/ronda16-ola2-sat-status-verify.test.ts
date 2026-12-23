import { afterEach, describe, expect, test } from 'bun:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildConsultaCfdiSoapEnvelope,
  handleCheck69B,
  handleUpsert69BBatch,
  handleVerifyBatch,
  type VerifyBatchPayload
} from '../supabase/functions/sat-status-verify/handlers';
import {
  extractComprobanteAttr,
  extractXmlTagValue,
  normalizeValidacionEfos,
  rank69BSituacion,
  resolveCfdiEffectivePeriod,
  resolveSatTotalLiteral
} from '../supabase/functions/sat-status-verify/verify-helpers';
import {
  extractSoapTagValue,
  normalizeValidacionEfos as clientNormalizeValidacionEfos,
  querySatCfdiStatusSoap
} from '../src/shared/sat-cfdi-status';
import {
  pickMostConclusive69B as srcPickMostConclusive69B,
  type Sat69BPrecedenceItem
} from '../src/shared/sat-69b-precedence';
import { pickMostConclusive69B as edgePickMostConclusive69B } from '../supabase/functions/_shared/sat-69b-precedence';
import { dedupe69BRecordsByPrecedence } from '../src/lib/supabase/supabase-cxc-sat';
import type { Sat69BRecord } from '../src/shared/sat-69b';

type Row = Record<string, unknown>;
interface FakeDb {
  tables: Record<string, Row[]>;
  updates: Array<{ table: string; values: Row; filters: Array<[string, unknown]> }>;
  upserts: Array<{ table: string; rows: Row[] }>;
  selects: Array<{ table: string; cols: string; filters: Array<[string, unknown]> }>;
}

function makeFakeSupabase(tables: Record<string, Row[]>): { client: SupabaseClient; db: FakeDb } {
  const db: FakeDb = { tables, updates: [], upserts: [], selects: [] };
  function from(table: string) {
    const filters: Array<[string, unknown]> = [];
    let mode: 'select' | 'update' = 'select';
    let cols = '*';
    let values: Row = {};
    const apply = (): Row[] =>
      (db.tables[table] || []).filter((row) =>
        filters.every(([k, v]) => (Array.isArray(v) ? v.includes(row[k]) : row[k] === v))
      );
    const builder = {
      select(c: string) {
        if (mode === 'select') cols = c;
        return builder;
      },
      update(v: Row) {
        mode = 'update';
        values = v;
        return builder;
      },
      eq(k: string, v: unknown) {
        filters.push([k, v]);
        return builder;
      },
      in(k: string, v: unknown[]) {
        filters.push([k, v]);
        return builder;
      },
      upsert(rows: Row[]) {
        db.upserts.push({ table, rows });
        return Promise.resolve({ data: null, error: null });
      },
      then(resolve: (v: { data: Row[]; error: null }) => unknown) {
        if (mode === 'update') db.updates.push({ table, values, filters: [...filters] });
        else db.selects.push({ table, cols, filters: [...filters] });
        return Promise.resolve({ data: mode === 'update' ? [] : apply(), error: null }).then(resolve);
      }
    };
    return builder;
  }
  async function rpc(name:string, input:Row) {
    if (name==='sat_prepare_manual') return { data: 'manual', error: null };
    if (name!=='sat_confirm_manual') throw Error('RPC inesperada');
    db.updates.push({table:'sat_checks',values:input.p_result as Row,
      filters:[['company_id',input.p_company],['doc',input.p_doc]]});
    return {data:true,error:null};
  }
  return { client: { from, rpc } as unknown as SupabaseClient, db };
}

const SAT_VIGENTE = '<s:Envelope><a:CodigoEstatus>S - OK</a:CodigoEstatus><a:Estado>Vigente</a:Estado><a:EstatusCancelacion/></s:Envelope>';
const SAT_CANCELADO = '<s:Envelope><a:CodigoEstatus>S - OK</a:CodigoEstatus><a:Estado>Cancelado</a:Estado></s:Envelope>';
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockSat(body: string): string[] {
  const sent: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent.push(String(init?.body ?? ''));
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return sent;
}

const XML_I = '<?xml version="1.0"?><cfdi:Comprobante Version="4.0" TipoDeComprobante="I" Total="1160.50" SubTotal="1000"/>';
const XML_P = '<cfdi:Comprobante Version="4.0" TipoDeComprobante="P" Total="0"/>';

function cfdiRow(over: Row): Row {
  return {
    id: 'cfdi-1',
    company_id: 'comp-A',
    uuid: 'aaaaaaaa-0000-4000-8000-000000000001',
    status_sat: 'VIGENTE',
    poliza_id: null,
    emisor_rfc: 'EMI010101AAA',
    receptor_rfc: 'REC020202BBB',
    total: 999999,
    xml_raw: XML_I,
    tipo_comprobante: 'I',
    fecha: '2026-03-15T12:00:00Z',
    fecha_pago: null,
    ...over
  };
}

async function runVerify(client: SupabaseClient, payload: VerifyBatchPayload) {
  const res = await handleVerifyBatch(client, payload, {});
  return (await res.json()) as {
    ok: boolean;
    results: Array<Record<string, unknown>>;
    summary: Record<string, number>;
  };
}

describe('Ronda 16 Ola 2 — sat-status-verify', () => {
  test('1. precedencia 69-B conclusiva', () => {
    expect(rank69BSituacion('SENTENCIA_FAVORABLE')).toBeGreaterThan(rank69BSituacion('DEFINITIVO'));
    expect(rank69BSituacion('FAVORABLE')).toBeGreaterThan(rank69BSituacion('PRESUNTO'));
    expect(rank69BSituacion('DESVIRTUADO')).toBeGreaterThan(rank69BSituacion('PRESUNTO'));
    expect(rank69BSituacion('DEFINITIVO')).toBeGreaterThan(rank69BSituacion('PRESUNTO'));
    expect(rank69BSituacion('xyz')).toBe(0);
  });

  test('2. UPSERT_69B_BATCH: dedupe en lote y no pisa conclusivo existente', async () => {
    const { client, db } = makeFakeSupabase({
      sat_efos_69b: [
        { rfc: 'AAA010101AAA', situacion: 'DESVIRTUADO' },
        { rfc: 'BBB010101BBB', situacion: 'PRESUNTO' }
      ]
    });
    const res = await handleUpsert69BBatch(
      client,
      {
        action: 'UPSERT_69B_BATCH',
        records: [
          { rfc: 'AAA010101AAA', situacion: 'Presunto' },
          { rfc: 'BBB010101BBB', situacion: 'Definitivo' },
          { rfc: 'CCC010101CCC', situacion: 'Presunto' },
          { rfc: 'CCC010101CCC', situacion: 'Sentencia favorable' }
        ]
      },
      {}
    );
    const body = (await res.json()) as { upsertedCount: number; skippedConclusiveCount: number };
    expect(body.skippedConclusiveCount).toBe(1);
    expect(body.upsertedCount).toBe(2);
    const saved = db.upserts.flatMap((u) => u.rows);
    expect(saved.find((r) => r.rfc === 'AAA010101AAA')).toBeUndefined();
    expect(saved.find((r) => r.rfc === 'BBB010101BBB')?.situacion).toBe('DEFINITIVO');
    expect(saved.find((r) => r.rfc === 'CCC010101CCC')).toMatchObject({ situacion: 'FAVORABLE', status: 'LIMPIO' });
    expect(saved.find((r) => r.rfc === 'BBB010101BBB')?.status).toBe('DEFINITIVO_EFOS');
  });

  test('Un estado ambiguo no clasifica al tercero ni deja un lote parcial', async () => {
    const { client, db } = makeFakeSupabase({ sat_efos_69b: [
      { rfc: 'AAA010101AAA', situacion: 'Sentencia desfavorable' }
    ] });
    const check = await handleCheck69B(client, { action: 'CHECK_69B', companyId: 'c', rfcs: ['AAA010101AAA'] }, {});
    expect(check.status).toBe(409);
    expect(db.updates).toHaveLength(0);
    const upload = await handleUpsert69BBatch(client, {
      action: 'UPSERT_69B_BATCH', records: [
        { rfc: 'BBB010101BBB', situacion: 'Definitivo' },
        { rfc: 'CCC010101CCC', situacion: 'Sentencia desfavorable' }
      ]
    }, {});
    expect(upload.status).toBe(400);
    expect(await upload.text()).toContain('fila 2');
    expect(db.upserts).toHaveLength(0);
  });

  test('3. cliente: dedupe 69-B por precedencia', () => {
    const recs = [
      { rfc: 'AAA010101AAA', nombre: 'x', situacion: 'DESVIRTUADO' },
      { rfc: 'AAA010101AAA', nombre: 'x', situacion: 'PRESUNTO' },
      { rfc: 'BBB010101BBB', nombre: 'y', situacion: 'PRESUNTO' }
    ] as unknown as Sat69BRecord[];
    const out = dedupe69BRecordsByPrecedence(recs);
    expect(out).toHaveLength(2);
    expect(out.find((r) => r.rfc === 'AAA010101AAA')?.situacion).toBe('DESVIRTUADO');
  });

  test('4. Total literal de xml_raw (0 para Tipo P) y mes efectivo CDMX', () => {
    expect(extractComprobanteAttr(XML_I, 'Total')).toBe('1160.50');
    expect(resolveSatTotalLiteral({ xmlRaw: XML_I, tipoComprobante: 'I', fallbackTotal: 5 })).toBe('1160.500000');
    expect(resolveSatTotalLiteral({ xmlRaw: XML_P, tipoComprobante: 'P', fallbackTotal: 5 })).toBe('0.000000');
    expect(resolveSatTotalLiteral({ xmlRaw: '<x/>', tipoComprobante: 'I', fallbackTotal: 12.5 })).toBe('12.500000');
    // 2026-04-01T02:00Z = 31-mar 20:00 CDMX -> periodo 3
    expect(resolveCfdiEffectivePeriod({ fecha: '2026-04-01T02:00:00Z', tipo_comprobante: 'I' })).toEqual({
      ejercicio: 2026,
      periodo: 3
    });
    expect(resolveCfdiEffectivePeriod({ fecha: '2026-04-01T00:00:00Z', tipo_comprobante: 'I' })?.periodo).toBe(4);
    expect(
      resolveCfdiEffectivePeriod({ fecha: '2026-01-10T12:00:00Z', fecha_pago: '2026-02-05', tipo_comprobante: 'P' })
    ).toEqual({ ejercicio: 2026, periodo: 2 });
    const env = buildConsultaCfdiSoapEnvelope({ emisorRfc: 'A', receptorRfc: 'B', total: '1160.50', uuid: 'u' });
    expect(env).toContain('tt=1160.500000');
  });

  test('5. VERIFY_BATCH ignora uuid/rfc/total del cliente y usa cfdi_documents + xml_raw', async () => {
    const sent = mockSat(SAT_VIGENTE);
    const { client, db } = makeFakeSupabase({
      cfdi_documents: [cfdiRow({}), cfdiRow({ id: 'cfdi-otra', company_id: 'comp-B' })],
      period_locks: []
    });
    const out = await runVerify(client, {
      companyId: 'comp-A',
      items: [
        {
          cfdiId: 'cfdi-1',
          uuid: 'FORGED-UUID',
          emisorRfc: 'FAKE010101XXX',
          receptorRfc: 'FAKE020202YYY',
          total: 1
        },
        { cfdiId: 'cfdi-otra' }
      ]
    });
    expect(out.results[0]?.uuid).toBe('AAAAAAAA-0000-4000-8000-000000000001');
    expect(out.results[0]?.updated).toBe(true);
    expect(out.results[1]?.ok).toBe(false); // otra empresa
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('re=EMI010101AAA&rr=REC020202BBB&tt=1160.500000&id=AAAAAAAA-0000-4000-8000-000000000001');
    expect(sent[0]).not.toContain('FORGED');
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]?.filters).toContainEqual(['company_id', 'comp-A']);
  });

  test('6. VERIFY_BATCH Tipo P envía total 0', async () => {
    const sent = mockSat(SAT_VIGENTE);
    const { client } = makeFakeSupabase({
      cfdi_documents: [cfdiRow({ tipo_comprobante: 'P', xml_raw: XML_P, total: 0, fecha_pago: '2026-03-20' })],
      period_locks: []
    });
    await runVerify(client, { companyId: 'comp-A', items: [{ cfdiId: 'cfdi-1' }] });
    expect(sent[0]).toContain('tt=0.000000');
  });

  test('7. VERIFY_BATCH confirma el resultado por RPC sin escritura directa en un periodo bloqueado', async () => {
    mockSat(SAT_CANCELADO);
    const { client, db } = makeFakeSupabase({
      cfdi_documents: [cfdiRow({ poliza_id: 'pol-1' })],
      period_locks: [{ company_id: 'comp-A', ejercicio: 2026, periodo: 3, is_locked: true }]
    });
    const out = await runVerify(client, { companyId: 'comp-A', items: [{ cfdiId: 'cfdi-1' }] });
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toMatchObject({table:'sat_checks',values:{status:'CANCELADO'}});
    expect(out.results[0]?.periodLocked).toBe(true);
    expect(out.results[0]?.evidenceSaved).toBe(true);
    expect(out.results[0]?.statusSat).toBe('CANCELADO');
    expect(out.results[0]?.previousStatusSat).toBe('VIGENTE');
    expect(out.summary.periodLocked).toBe(1);
  });

  test('8. VERIFY_BATCH muta si el periodo bloqueado es otro mes', async () => {
    mockSat(SAT_CANCELADO);
    const { client, db } = makeFakeSupabase({
      cfdi_documents: [cfdiRow({})],
      period_locks: [{ company_id: 'comp-A', ejercicio: 2026, periodo: 2, is_locked: true }]
    });
    const out = await runVerify(client, { companyId: 'comp-A', items: [{ cfdiId: 'cfdi-1' }] });
    expect(db.updates).toHaveLength(1);
    expect(out.results[0]?.updated).toBe(true);
  });

  test('9. Precedencia Art. 69-B por fecha DOF: DESVIRTUADO reciente prevalece sobre DEFINITIVO anterior en dedupe, CHECK_69B y UPSERT_69B_BATCH', async () => {
    // Paridad exacta entre src/shared/sat-69b-precedence.ts y supabase/functions/_shared/sat-69b-precedence.ts
    const oldDef: Sat69BPrecedenceItem = { situacion: 'DEFINITIVO', publicacionDof: '2023-01-15' };
    const newerDesv: Sat69BPrecedenceItem = { situacion: 'DESVIRTUADO', publicacionDof: '2025-06-20' };
    const newestPresunto: Sat69BPrecedenceItem = { situacion: 'PRESUNTO', publicacionDof: '2026-01-01' };
    expect(srcPickMostConclusive69B(oldDef, newerDesv)).toEqual(newerDesv);
    expect(edgePickMostConclusive69B(oldDef, newerDesv)).toEqual(newerDesv);
    expect(edgePickMostConclusive69B(newerDesv, oldDef)).toEqual(newerDesv);
    expect(edgePickMostConclusive69B(newerDesv, newestPresunto)).toEqual(newerDesv);

    // dedupe69BRecordsByPrecedence en cliente
    const deduped = dedupe69BRecordsByPrecedence([
      { rfc: 'DEF010101AAA', nombre: 'Old Def', situacion: 'DEFINITIVO', status: 'DEFINITIVO_EFOS', publicacionDof: '2023-01-15' },
      { rfc: 'DEF010101AAA', nombre: 'Newer Desv', situacion: 'DESVIRTUADO', status: 'DESVIRTUADO', publicacionDof: '2025-06-20' }
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.situacion).toBe('DESVIRTUADO');

    // CHECK_69B conserva el más reciente por DOF
    const { client: checkClient } = makeFakeSupabase({
      sat_efos_69b: [
        { rfc: 'DEF010101AAA', nombre: 'Old Def', situacion: 'DEFINITIVO', fecha_publicacion: '2023-01-15' },
        { rfc: 'DEF010101AAA', nombre: 'Newer Desv', situacion: 'DESVIRTUADO', fecha_publicacion: '2025-06-20' }
      ]
    });
    const checkRes = await handleCheck69B(checkClient, { action: 'CHECK_69B', rfcs: ['DEF010101AAA'] }, {});
    const checkBody = (await checkRes.json()) as { matches: Array<{ situacion: string }> };
    expect(checkBody.matches[0]?.situacion).toBe('DESVIRTUADO');

    // UPSERT_69B_BATCH actualiza DEFINITIVO antiguo si entra DESVIRTUADO más reciente, pero no al revés
    const { client: upsertClient, db: upsertDb } = makeFakeSupabase({
      sat_efos_69b: [
        { rfc: 'DEF010101AAA', situacion: 'DEFINITIVO', fecha_publicacion: '2023-01-15' },
        { rfc: 'DES020202BBB', situacion: 'DESVIRTUADO', fecha_publicacion: '2025-06-20' }
      ]
    });
    const upsertRes = await handleUpsert69BBatch(
      upsertClient,
      {
        action: 'UPSERT_69B_BATCH',
        records: [
          { rfc: 'DEF010101AAA', situacion: 'DESVIRTUADO', fechaPublicacion: '2025-06-20' },
          { rfc: 'DES020202BBB', situacion: 'DEFINITIVO', fechaPublicacion: '2023-01-15' }
        ]
      },
      {}
    );
    const upsertBody = (await upsertRes.json()) as { upsertedCount: number; skippedConclusiveCount: number };
    expect(upsertBody.upsertedCount).toBe(1);
    expect(upsertBody.skippedConclusiveCount).toBe(1);
    const saved = upsertDb.upserts.flatMap((u) => u.rows);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.rfc).toBe('DEF010101AAA');
    expect(saved[0]?.situacion).toBe('DESVIRTUADO');
  });

  test('10. Normalización validacion_efos y manejo i:nil="true" consistente entre Edge y sat-cfdi-status', async () => {
    const soapWithNil = `<s:Envelope><s:Body><ConsultaResponse><ConsultaResult>
      <a:CodigoEstatus>S - Comprobante obtenido satisfactoriamente.</a:CodigoEstatus>
      <a:EsCancelable>Cancelable sin aceptación</a:EsCancelable>
      <a:Estado>Vigente</a:Estado>
      <a:EstatusCancelacion i:nil="true"/>
      <a:ValidacionEFOS>100</a:ValidacionEFOS>
    </ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`;

    expect(extractXmlTagValue(soapWithNil, 'EstatusCancelacion')).toBeNull();
    expect(extractSoapTagValue(soapWithNil, 'EstatusCancelacion')).toBeNull();
    expect(normalizeValidacionEfos('100')).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
    expect(clientNormalizeValidacionEfos('100')).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
    expect(normalizeValidacionEfos('200')).toBe('200_LIMPIO');
    expect(clientNormalizeValidacionEfos(null)).toBe('200_LIMPIO');

    mockSat(soapWithNil);
    const { client } = makeFakeSupabase({ cfdi_documents: [cfdiRow({})], period_locks: [] });
    const edgeOut = await runVerify(client, { companyId: 'comp-A', items: [{ cfdiId: 'cfdi-1' }] });
    expect(edgeOut.results[0]?.estatusCancelacion).toBeNull();
    expect(edgeOut.results[0]?.validacionEfos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');

    const clientOut = await querySatCfdiStatusSoap({
      emisorRfc: 'EMI010101AAA',
      receptorRfc: 'REC020202BBB',
      total: 1160.5,
      uuid: 'aaaaaaaa-0000-4000-8000-000000000001'
    });
    expect(clientOut.estatusCancelacion).toBe('Ninguno');
    expect(clientOut.validacionEfos).toBe('100_PRESUNTO_O_DEFINITIVO_69B');
  });
});
