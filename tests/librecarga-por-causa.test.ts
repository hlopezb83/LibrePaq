import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import { groupByCause } from '../src/lib/librecarga/causas';
import { caseDetail, reviewGroups, revisionKey, type Pending } from '../src/lib/librecarga/pendientes';
import { company, context, event, id, uuid } from './librecarga-fixtures';

const sample = event('accrual_cost');
const row: Pending = { ...sample, ...sample.data };
test('todas las páginas, incluso con tope reducido del servidor, sin leer XML ni descargar cada evento', async () => {
  const rows = Array.from({ length: 1017 }, (_, n) => ({ ...row, id: String(n+1).padStart(4,'0') }));
  let mode = 'ok', calls = 0;
  const db = createClient<Database>('http://127.0.0.1:9', 'test', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input)), p = url.searchParams;
      expect(p.get('company_id')).toBe('eq.' + company);
      expect(init?.method).toBe('GET');
      if (!url.pathname.endsWith('/lc_proposals')) return Response.json([]);
      if (mode === 'rejections' && p.has('source')) {
        expect(p.get('select')).toBe('kind,source,version');
        return Response.json([
          { kind: row.kind, source: row.source, version: 2 },
          { kind: 'commission', source: row.source, version: 1 },
        ]);
      }
      if (mode === 'error') return Response.json({ message: 'consulta fallida' }, { status: 400 });
      if (p.has('version')) {
        expect(p.get('id')).toBe('eq.' + sample.id);
        expect(p.get('version')).toBe('eq.1');
        return Response.json([{ ...sample, version: mode === 'stale' ? 2 : 1 }]);
      }
      expect(p.get('select')).not.toContain('xml');
      expect(p.get('select')?.split(',')).not.toContain('data');
      expect(p.get('select')).toContain('reference:data->>reference');
      expect(p.get('status')).toBe('in.(pending,blocked,rejected)');
      expect(p.get('order')).toBe('id.asc');
      calls++;
      if (mode === 'other') return Response.json([{ ...row, company_id: 'other' }]);
      if (mode === 'stalled') return Response.json([row]);
      if (mode === 'rejections') return Response.json(p.has('id') ? [] : [
        { ...row, id: '1', status: 'rejected' },
        { ...row, id: '2', status: 'rejected', kind: 'commission' },
      ]);
      return Response.json(rows.filter(r => r.id > (p.get('id')?.slice(3) || '')).slice(0,150));
    }, { preconnect: () => {} }) },
  });
  const groups = await reviewGroups(company, db);
  expect(calls).toBe(8);
  expect(groups).toHaveLength(1);
  expect(groups[0]!.mapping).toBe('role:accrual_cost');
  expect(groups[0]!.rows).toHaveLength(1017);
  expect((await caseDetail(company, row, db)).id).toBe(sample.id);
  mode = 'stale';
  await expect(caseDetail(company, row, db)).rejects.toThrow('cambió');
  mode = 'error';
  await expect(caseDetail(company, row, db)).rejects.toThrow('fallida');
  await expect(reviewGroups(company, db)).rejects.toThrow('fallida');
  for (mode of ['stalled', 'other']) await expect(reviewGroups(company, db)).rejects.toThrow('cambió');
  mode = 'rejections';
  expect((await reviewGroups(company, db)).flatMap(g => g.rows.map(p => p.id))).toEqual(['2']);
});

test('una empresa y versión por caso, sin duplicar causas ni habilitar decisiones sobre el grupo', () => {
  const c = context(), cost = id(c, 'role:accrual_cost');
  const cause = (changes: Partial<Pending>) => groupByCause(company, [{ ...row,...changes }], c)[0];
  expect(cause({ company_id: 'otra' })).toBeUndefined();
  expect(cause({ status: 'approved' })).toBeUndefined();
  expect(revisionKey(row)).not.toBe(revisionKey({ ...row, version: 2 }));
  expect(revisionKey(row)).not.toBe(revisionKey({ ...row, company_id: 'otra' }));
  const inputs: Array<[Partial<Pending>, string]> = [
    [{},'manual:accrual_cost'], [{ issue: 'Sin relación de facturación' },'invoice'],
    [{ issue: 'Falta UUID' },'cfdi'], [{ issue: 'Cargo pendiente' },'bank'],
    [{ issue: 'Sin paridad' },'rate'], [{ rate: 1, currency: 'USD' },'rate'], [{ rate: 2 },'rate'],
    [{ kind: 'rep', status: 'blocked' },'rep'], [{ state: 'cancelled' },'reverse'], [{ opening: true },'opening'],
    [{ status: 'rejected' },'rejected:accrual_cost'], [{ state: 'pending' },'origin:accrual_cost'],
    [{ support: undefined },'LC_ACCRUAL_SUPPORT'], [{ kind: 'commission', amount: 0 },'LC_COMMISSION_AMOUNT'],
    [{ kind: 'commission' },'LC_COMMISSION_SOURCE'], [{ kind: 'purchase',foreign:true },'foreign'],
    [{ kind: 'receipt',bankId: 'missing' },'map:bank:missing'],
    [{ kind: 'transfer',bankId: 'bank-1',targetBankId:'absent' },'map:bank:absent'],
    [{ allocations: [{ ...row.allocations![0]!, mode: 'AIR' }] }, 'map:mode:AIR'],
    [{ allocations: [{ ...row.allocations![0]!, category: 'ins' }] }, 'map:category:accrual_cost:ins'],
  ];
  for (const [change, expected] of inputs) expect(cause(change)?.code).toBe(expected);
  const payment = event('commission_payment', { support: 'bank:' + uuid });
  expect(cause({ ...payment,...payment.data })?.code).toBe('manual:commission_payment');
  c.mappings = c.mappings.filter(m => m.key !== 'role:unapplied_payment');
  expect(cause({ ...payment,...payment.data })?.mapping).toBe('role:unapplied_payment');
  c.accounts.find(a => a.id === cost)!.type = 'CAPITAL';
  expect(cause({})?.title).toContain('tipo de cuenta');
  c.mappings.push({ company_id: 'otra', key: 'role:accrual_cost', account_id: cost, segment_id: null });
  c.mappings = c.mappings.filter(m => m.key !== 'role:accrual_cost' || m.company_id !== company);
  expect(cause({})?.title).toContain('Falta la cuenta');
  const list = groupByCause(company, [row, { ...row, id: 'b', support: '' }, { ...row, id: 'c' }], c);
  expect(list.map(g => g.rows.length)).toEqual([2,1]);
});
