import { expect, spyOn, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import * as catalogs from '../src/lib/librecarga/catalogos';
import * as service from '../src/lib/librecarga/servicio';
import { approveBatch, eligibleForBatch, previewBatch } from '../src/lib/librecarga/lotes';
import type { Pending } from '../src/lib/librecarga/pendientes';
import { company, context, day, event } from './librecarga-fixtures';

const firm = { id: company, name: 'Empresa', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day };
function catalogFixture() {
  const { accounts, mappings, segments } = context();
  return { mappings, segments, parties: [], accounts: accounts.map(a => ({
    ...a, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0,
  })) };
}

function fixture(purchase = false) {
  const events = [1, 2].map(n => {
    const source = crypto.randomUUID();
    const item = event(purchase ? 'purchase' : 'accrual_cost', { amount: n * 116, support: source });
    return { ...item, source, id: crypto.randomUUID() };
  });
  const rows = events.map(p => ({ ...p, ...p.data }));
  const state = { fingerprint: 'token', change: false, error: '', lost: false, bad: false, calls: 0 };
  const payloads: string[] = [];
  const db = createClient<Database, 'public'>('http://127.0.0.1:5000', 'ci-mock', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (url: RequestInfo | URL, options?: RequestInit) => {
      const path = new URL(String(url)).pathname.split('/').at(-1);
      if (path === 'lc_proposals') return Response.json([...events].reverse());
      if (path === 'period_locks') return Response.json([]);
      if (path === 'lc_batch_fingerprint') {
        state.calls++;
        return Response.json(state.change && state.calls > 1 ? 'changed' : state.fingerprint);
      }
      if (path !== 'lc_review_batch') throw Error('Ruta no simulada');
      payloads.push(String(options?.body));
      const { p_request } = JSON.parse(String(options?.body));
      if (state.error) return Response.json({ message: state.error }, { status: 400 });
      if (state.lost) return Response.json({ message: 'lost' }, { status: 400 });
      return Response.json({ requestId: p_request, count: 2, results: rows.map((p, i) => ({
        id: p.id, status: 'approved', poliza_id: state.bad ? 'repetida' : 'j-' + i,
      })).reverse() });
    }, { preconnect: () => {} }) },
  });
  return { db, rows, events, state, payloads };
}

test('el lote separa empresas, fuentes, meses y operaciones que requieren una decisión individual', async () => {
  const { db, rows, state } = fixture();
  const a = rows[0]!, b = rows[1]!;
  for (const change of [{ status:'blocked' }, { previous_poliza_id:'old' }, { kind:'payment' },
    { opening:true }, { amount:0 }, { issue:'dato ausente' }, { foreign:true }, { state:'cancelled' },
    { coveredOn:'2027-01-01' }, { allocations:[{ ...a.allocations![0]!, thirdParty:true }] }] satisfies Partial<Pending>[]) {
    expect(eligibleForBatch({ ...a, ...change })).toBeFalse();
  }
  expect(eligibleForBatch({ ...a, kind:'purchase', method:'PUE' })).toBeFalse();
  for (const list of [[a], Array(21).fill(a), [a, a], [a, { ...b, source:a.source }], [a, { ...b, company_id:'otra' }],
    [a, { ...b, date:'2026-11-03' }], [a, { ...b, currency:'USD' }]]) {
    await expect(previewBatch(firm, list, db)).rejects.toThrow();
  }
  expect(state.calls).toBe(0);
});

test('previsualización en orden con catálogo común, cambio de versión y cambio durante el cálculo', async () => {
  const { db, rows, events, state, payloads } = fixture();
  const catalog = spyOn(catalogs, 'catalog').mockResolvedValue(catalogFixture());
  try {
    const shown = await previewBatch(firm, rows, db);
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(shown.items.map(i => i.row.id)).toEqual(rows.map(r => r.id));
    expect(shown.items.map(i => i.plan.movements.reduce((s,m) => s + m.cargo, 0))).toEqual([116,232]);
    expect(state.calls).toBe(2);
    state.calls = 0; state.change = true;
    await expect(previewBatch(firm,rows,db)).rejects.toThrow('cambió');
    events[0]!.version++;
    await expect(previewBatch(firm,rows,db)).rejects.toThrow('cambió');
    expect(payloads).toHaveLength(0);
  } finally { catalog.mockRestore(); }
});

test('acuse perdido, cierre, reintento exacto, póliza repetida y aislamiento en la confirmación', async () => {
  const { db, rows, state, payloads } = fixture();
  const catalog = spyOn(catalogs, 'catalog').mockResolvedValue(catalogFixture());
  try {
    const shown = await previewBatch(firm, rows, db);
    await expect(approveBatch({ ...firm, id:'otra' },shown,db)).rejects.toThrow('cambió');
    expect(payloads).toHaveLength(0);
    state.lost = true;
    await expect(approveBatch(firm,shown,db)).rejects.toThrow('acuse');
    state.lost = false;
    expect((await approveBatch(firm,shown,db)).map(r => r.polizaId)).toEqual(['j-0','j-1']);
    expect(payloads[0]).toBe(payloads[1]);
    state.bad = true;
    await expect(approveBatch(firm,shown,db)).rejects.toThrow('acuse');
    for (const [code,msg] of [['LC_BATCH_STALE','cambió'],['LC_PERIOD_LOCKED','cerrado'],
      ['LC_BATCH_MIXED','Separa'],['LC_BATCH_CONFLICT','otra revisión'],['LC_FORBIDDEN','permiso']] as const) {
      state.error = code;
      await expect(approveBatch(firm,shown,db)).rejects.toThrow(msg);
    }
  } finally { catalog.mockRestore(); }
});

test('una compra sin regla o con distinta versión requiere revisión individual', async () => {
  const { db, rows } = fixture(true);
  const rule = { id:'regla', version:1, targetId:'costo' };
  const plan = (version: number) => ({ poliza: { tipo:'DIARIO' as const, ejercicio:2026, periodo:12,
    fecha:day, concepto:'Prueba', reviewStatus:'APROBADA' as const,
    reclassRules: version ? [{ ...rule, version }] : [] }, cfdi:null,
    movements: ['costo','proveedor'].map((accountId,i) => ({accountId,accountCode:accountId,accountName:accountId,
      cargo:i ? 0 : 116,abono:i ? 116 : 0,referencia:'R',concepto:'Prueba'})) });
  const calc = spyOn(service,'preview').mockResolvedValue(plan(1));
  try {
    expect((await previewBatch(firm,rows,db)).items).toHaveLength(2);
    for (const v of [0,2]) {
      calc.mockResolvedValueOnce(plan(v));
      await expect(previewBatch(firm,rows,db)).rejects.toThrow('regla exacta');
    }
  } finally { calc.mockRestore(); }
});
