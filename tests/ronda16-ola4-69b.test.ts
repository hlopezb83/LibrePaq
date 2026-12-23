import './setup-test-db';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  batchGenerateAutoPolizasFromCfdiIds,
  createCompanyRecord,
  deleteCompanyRecord,
  generateAutoPolizaFromCfdiId,
  initDatabase,
  insertParsedCfdiRecord
} from '../src/server/db';
import { db } from '../src/server/connection';
import { upsertSat69BBatchRepo } from '../src/server/repositories/sat-69b.repo';
import { satRoutes } from '../src/server/routes/sat.routes';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { buildConcentratedBatchGroups, checkCfdi69BBlock } from '../src/shared/engine/auto-poliza-batch';
import { normalizeRfc69BKey, parseSat69BCsv, pickMostConclusive69B, type Sat69BSituacion } from '../src/shared/sat-69b';
import { getSuperAdminEmails } from '../src/shared/superadmin';
import type { Company } from '../src/shared/types';

const createdCompanyIds: string[] = [];
const TEST_69B_RFCS = ['PRE210101AA1', 'DEF210101AA1', 'CLI210101AA1', 'DSV210101AA1', 'BTC210101AA1', 'BTD210101AA1'];

function cleanup69bRows(): void {
  const ph = TEST_69B_RFCS.map(() => '?').join(',');
  db.prepare(`DELETE FROM sat_efos_69b WHERE rfc IN (${ph})`).run(...TEST_69B_RFCS);
}

beforeAll(() => {
  initDatabase();
  cleanup69bRows();
});

afterAll(() => {
  cleanup69bRows();
  for (const id of createdCompanyIds) {
    try {
      deleteCompanyRecord(id);
    } catch {
      // ignore
    }
  }
});

const baseCfdi = {
  direction: 'RECIBIDO' as const,
  emisorRfc: 'ZZZ210101AA1',
  receptorRfc: 'EMP210101AA1',
  validacionEfos: null
};

describe('Ronda 16 Ola 4 — 69-B: precedencia y bloqueo (P0-7 / P0-14)', () => {
  test('DEFINITIVO siempre bloquea, incluso con allowEfos69B', () => {
    const noFlag = checkCfdi69BBlock(baseCfdi, 'DEFINITIVO_EFOS', null);
    expect(noFlag.isBlocked).toBe(true);
    expect(noFlag.severity).toBe('DEFINITIVO');
    expect(noFlag.reason).toContain('EFOS_69B_BLOCKED');
    const withFlag = checkCfdi69BBlock(baseCfdi, null, 'DEFINITIVO', { allowEfos69B: true });
    expect(withFlag.isBlocked).toBe(true);
    expect(withFlag.severity).toBe('DEFINITIVO');
  });

  test('PRESUNTO bloquea salvo allowEfos69B explícito', () => {
    const blocked = checkCfdi69BBlock(baseCfdi, 'PRESUNTO_EFOS', null);
    expect(blocked.isBlocked).toBe(true);
    expect(blocked.severity).toBe('PRESUNTO');
    const allowed = checkCfdi69BBlock(baseCfdi, null, 'PRESUNTO', { allowEfos69B: true });
    expect(allowed.isBlocked).toBe(false);
    expect(allowed.severity).toBe('PRESUNTO');
    const flagFalse = checkCfdi69BBlock(baseCfdi, null, 'PRESUNTO', { allowEfos69B: false });
    expect(flagFalse.isBlocked).toBe(true);
  });

  test('EMITIDO nunca se bloquea por 69-B', () => {
    const emitido = {
      direction: 'EMITIDO' as const,
      emisorRfc: 'EMP210101AA1',
      receptorRfc: 'EFO120101AB1',
      validacionEfos: '100'
    };
    const res = checkCfdi69BBlock(emitido, 'DEFINITIVO_EFOS', 'DEFINITIVO');
    expect(res.isBlocked).toBe(false);
    expect(res.severity).toBeNull();
  });

  test('DESVIRTUADO / FAVORABLE levantan bloqueos previos de PRESUNTO', () => {
    const desv = checkCfdi69BBlock(
      { ...baseCfdi, validacionEfos: '100' },
      'PRESUNTO_EFOS',
      'DESVIRTUADO'
    );
    expect(desv.isBlocked).toBe(false);
    expect(desv.severity).toBeNull();
    const fav = checkCfdi69BBlock(baseCfdi, 'PRESUNTO_EFOS', 'SENTENCIA FAVORABLE');
    expect(fav.isBlocked).toBe(false);
    const tpDesv = checkCfdi69BBlock(baseCfdi, 'DESVIRTUADO', 'PRESUNTO');
    expect(tpDesv.isBlocked).toBe(false);
  });

  test('FAVORABLE del padrón levanta DEFINITIVO previo del tercero; LIMPIO no levanta nada', () => {
    expect(checkCfdi69BBlock(baseCfdi, 'DEFINITIVO_EFOS', 'FAVORABLE').isBlocked).toBe(false);
    expect(checkCfdi69BBlock(baseCfdi, 'LIMPIO', 'PRESUNTO').isBlocked).toBe(true);
    const clean = checkCfdi69BBlock(baseCfdi, 'LIMPIO', null);
    expect(clean.isBlocked).toBe(false);
    expect(clean.severity).toBeNull();
  });

  test('parser: estatus conclusivo prevalece sobre PRESUNTO sin importar el orden', () => {
    const csv = (rows: string[]) => rows.join('\n');
    const presThenDesv = parseSat69BCsv(
      csv([
        '1;ABC010101AB1;EMPRESA X;Presunto;500-05;03/01/2024;04/01/2024',
        '2;ABC010101AB1;EMPRESA X;Desvirtuado;500-05;03/06/2024;04/06/2024'
      ])
    );
    expect(presThenDesv.records.get('ABC010101AB1')?.situacion).toBe('DESVIRTUADO');
    const desvThenPres = parseSat69BCsv(
      csv([
        '1;ABC010101AB1;EMPRESA X;Desvirtuado;500-05;03/06/2024;04/06/2024',
        '2;ABC010101AB1;EMPRESA X;Presunto;500-05;03/01/2025;04/01/2025'
      ])
    );
    expect(desvThenPres.records.get('ABC010101AB1')?.situacion).toBe('DESVIRTUADO');
    expect(desvThenPres.desvirtuados).toBe(1);
    expect(desvThenPres.presuntos).toBe(0);
    const defThenPres = parseSat69BCsv(
      csv([
        '1;DEF010101AB1;EMPRESA Y;Definitivo;500-05;03/01/2023;04/01/2023',
        '2;DEF010101AB1;EMPRESA Y;Presunto;500-05;03/01/2024;04/01/2024'
      ])
    );
    expect(defThenPres.records.get('DEF010101AB1')?.status).toBe('DEFINITIVO_EFOS');
  });

  test('parser: entre conclusivos gana la fecha DOF más reciente', () => {
    const rows = [
      '1;FAV010101AB1;EMPRESA Z;Definitivo;500-05;03/01/2023;15/01/2023',
      '2;FAV010101AB1;EMPRESA Z;Sentencia Favorable;500-05;03/01/2024;20/06/2024'
    ];
    const forward = parseSat69BCsv(rows.join('\n'));
    expect(forward.records.get('FAV010101AB1')?.situacion).toBe('FAVORABLE');
    const reversed = parseSat69BCsv([rows[1]!, rows[0]!].join('\n'));
    expect(reversed.records.get('FAV010101AB1')?.situacion).toBe('FAVORABLE');
  });

  test('pickMostConclusive69B: empate sin fechas favorece DEFINITIVO salvo tie=next', () => {
    const def: { situacion: Sat69BSituacion } = { situacion: 'DEFINITIVO' };
    const desv: { situacion: Sat69BSituacion } = { situacion: 'DESVIRTUADO' };
    expect(pickMostConclusive69B(def, desv)).toBe(def);
    expect(pickMostConclusive69B(def, desv, { tie: 'next' })).toBe(desv);
  });

  test('normalizeRfc69BKey limpia espacios, guiones y minúsculas', () => {
    expect(normalizeRfc69BKey(' abc-010101 ab1 ')).toBe('ABC010101AB1');
    expect(normalizeRfc69BKey(null as unknown as string)).toBe('');
  });

  test('P2-01: buildConcentratedBatchGroups no duplica CFDIs repetidos', () => {
    const item = {
      cfdi: { id: 'c1', uuid: 'U-1', total: 10, moneda: 'MXN', tipoCambio: 1 },
      plan: { polizaType: 'Dr', polizaConcept: 'x', movements: [] },
      accountingDate: '2026-06-10',
      year: 2026,
      period: 6,
      counterpartyRfc: 'AAA010101AAA'
    } as unknown as Parameters<typeof buildConcentratedBatchGroups>[0][number];
    const groups = buildConcentratedBatchGroups([item, item], 'BY_DAY');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.cfdiIds).toEqual(['c1']);
  });
});

function makeCompany(name: string, rfc: string): Company {
  const comp = createCompanyRecord({
    name,
    rfc,
    regimenFiscal: '601',
    codigoPostal: '06700',
    currentYear: 2026,
    currentPeriod: 6
  });
  createdCompanyIds.push(comp.id);
  return comp;
}

function insertCfdi(
  comp: Company,
  uuid: string,
  counterpartyRfc: string,
  direction: 'RECIBIDO' | 'EMITIDO'
) {
  const xml = buildCfdi40Xml({
    uuid,
    fecha: '2026-06-12T10:00:00',
    tipoComprobante: 'I',
    serie: 'F',
    folio: uuid.slice(0, 4),
    emisorRfc: direction === 'RECIBIDO' ? counterpartyRfc : comp.rfc,
    emisorNombre: direction === 'RECIBIDO' ? 'Proveedor 69B' : comp.name,
    receptorRfc: direction === 'RECIBIDO' ? comp.rfc : counterpartyRfc,
    receptorNombre: direction === 'RECIBIDO' ? comp.name : 'Cliente 69B',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '80101500',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03'
  });
  return insertParsedCfdiRecord(comp, parseCfdiXmlString(xml));
}

describe('Ronda 16 Ola 4 — 69-B SQLite (individual, lote, padrón)', () => {
  test('PRESUNTO: bloquea sin flag y contabiliza con allowEfos69B (individual y lote)', () => {
    const comp = makeCompany('Presunto SA', 'PRS260101AA1');
    upsertSat69BBatchRepo([{ rfc: 'PRE210101AA1', nombre: 'PRESUNTA SA', situacion: 'PRESUNTO' }]);
    const a = insertCfdi(comp, 'A1111111-1111-4111-8111-111111111111', 'PRE210101AA1', 'RECIBIDO');
    const b = insertCfdi(comp, 'B2222222-2222-4222-8222-222222222222', 'PRE210101AA1', 'RECIBIDO');

    expect(() => generateAutoPolizaFromCfdiId(a.id)).toThrow(/EFOS_69B_BLOCKED/);
    const blockedBatch = batchGenerateAutoPolizasFromCfdiIds([b.id]);
    expect(blockedBatch.failedCount).toBe(1);

    const pol = generateAutoPolizaFromCfdiId(a.id, { allowEfos69B: true, counterAccountCode: '102-01-001' });
    expect(pol.id).toBeTruthy();
    const okBatch = batchGenerateAutoPolizasFromCfdiIds([b.id], { allowEfos69B: true, counterAccountCode: '102-01-001' });
    expect(okBatch.count).toBe(1);
    expect(okBatch.failedCount).toBe(0);
  });

  test('DEFINITIVO: bloqueado siempre, aun con allowEfos69B (individual y lote)', () => {
    const comp = makeCompany('Definitivo SA', 'DFN260101AA1');
    upsertSat69BBatchRepo([{ rfc: 'DEF210101AA1', nombre: 'DEFINITIVA SA', situacion: 'DEFINITIVO' }]);
    const a = insertCfdi(comp, 'C3333333-3333-4333-8333-333333333333', 'DEF210101AA1', 'RECIBIDO');
    expect(() => generateAutoPolizaFromCfdiId(a.id, { allowEfos69B: true })).toThrow(/EFOS_69B_BLOCKED/);
    const batch = batchGenerateAutoPolizasFromCfdiIds([a.id], { allowEfos69B: true });
    expect(batch.count).toBe(0);
    expect(batch.errors[0]?.error).toContain('EFOS_69B_BLOCKED');
    const concentrated = batchGenerateAutoPolizasFromCfdiIds([a.id], {
      allowEfos69B: true,
      groupingMode: 'BY_DAY'
    });
    expect(concentrated.count).toBe(0);
    expect(concentrated.failedCount).toBe(1);
  });

  test('EMITIDO hacia un EFOS DEFINITIVO no se bloquea', () => {
    const comp = makeCompany('Emisora SA', 'EMS260101AA1');
    upsertSat69BBatchRepo([{ rfc: 'CLI210101AA1', nombre: 'CLIENTE EFOS', situacion: 'DEFINITIVO' }]);
    const a = insertCfdi(comp, 'D4444444-4444-4444-8444-444444444444', 'CLI210101AA1', 'EMITIDO');
    const pol = generateAutoPolizaFromCfdiId(a.id, { counterAccountCode: '102-01-001' });
    expect(pol.id).toBeTruthy();
  });

  test('DESVIRTUADO posterior levanta el bloqueo previo y el padrón no se degrada a PRESUNTO', () => {
    const comp = makeCompany('Desvirtuado SA', 'DSV260101AA1');
    upsertSat69BBatchRepo([{ rfc: 'DSV210101AA1', nombre: 'DESV SA', situacion: 'PRESUNTO' }]);
    const a = insertCfdi(comp, 'E5555555-5555-4555-8555-555555555555', 'DSV210101AA1', 'RECIBIDO');
    expect(() => generateAutoPolizaFromCfdiId(a.id)).toThrow(/EFOS_69B_BLOCKED/);

    upsertSat69BBatchRepo([{ rfc: 'DSV210101AA1', nombre: 'DESV SA', situacion: 'Desvirtuado' }]);
    const stale = upsertSat69BBatchRepo([{ rfc: 'DSV210101AA1', nombre: 'DESV SA', situacion: 'Presunto' }]);
    expect(stale.upsertedCount).toBe(0);
    const row = db.query('SELECT situacion FROM sat_efos_69b WHERE rfc = ?').get('DSV210101AA1') as {
      situacion: string;
    };
    expect(row.situacion).toBe('DESVIRTUADO');
    expect(generateAutoPolizaFromCfdiId(a.id, { counterAccountCode: '102-01-001' }).id).toBeTruthy();
  });

  test('P2-01: IDs duplicados en lote concentrado no fallan por claim concurrente', () => {
    const comp = makeCompany('Dedup SA', 'DDP260101AA1');
    const a = insertCfdi(comp, 'F6666666-6666-4666-8666-666666666666', 'ZZZ210101AA1', 'RECIBIDO');
    const res = batchGenerateAutoPolizasFromCfdiIds([a.id, a.id, a.id], { groupingMode: 'BY_DAY', counterAccountCode: '102-01-001' });
    expect(res.failedCount).toBe(0);
    expect(res.count).toBe(1);
    const movs = res.createdPolizas[0]?.movements ?? [];
    const single = new Set(movs.map((m) => `${m.accountCode}|${m.cargo}|${m.abono}`));
    expect(single.size).toBe(movs.length);
  });
});

describe('Ronda 16 Ola 4 — POST /api/sat/69b-batch (P1-1)', () => {
  const api = new Hono().basePath('/api');
  api.route('/', satRoutes);
  const superEmail = getSuperAdminEmails()[0]!;

  const post = (body: unknown, email?: string) =>
    api.request('/api/sat/69b-batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(email ? { 'X-User-Id': 'u_test', 'X-User-Email': email } : { 'X-User-Id': 'u_nobody' })
      },
      body: JSON.stringify(body)
    });

  test('rechaza usuarios que no son SuperAdmin', async () => {
    const res = await post({ records: [] }, 'nadie@example.com');
    expect(res.status).toBe(403);
  });

  test('valida payload y normaliza RFCs con normalizeRfc69BKey', async () => {
    const bad = await post({ records: 'x' }, superEmail);
    expect(bad.status).toBe(400);
    const tooMany = await post({ records: new Array(1501).fill({}) }, superEmail);
    expect(tooMany.status).toBe(400);

    const res = await post(
      {
        records: [
          { rfc: ' btc-210101 aa1 ', nombre: 'Batch Uno', situacion: 'Presunto', publicacionDof: '01/02/2024' },
          { rfc: 'BTC210101AA1', nombre: 'Batch Uno', situacion: 'Definitivo', publicacionDof: '01/03/2024' },
          { rfc: 'XX', situacion: 'Definitivo' },
          { rfc: 'BTD210101AA1', situacion: 'desconocido' }
        ]
      },
      superEmail
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; upsertedCount: number; skippedCount: number };
    expect(json.ok).toBe(true);
    expect(json.upsertedCount).toBe(1);
    expect(json.skippedCount).toBe(2);
    const row = db.query('SELECT situacion, nombre FROM sat_efos_69b WHERE rfc = ?').get('BTC210101AA1') as {
      situacion: string;
      nombre: string;
    };
    expect(row.situacion).toBe('DEFINITIVO');
    expect(row.nombre).toBe('Batch Uno');
  });
});
