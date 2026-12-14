import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import { catalog, mappingOptions, repCandidates } from '../src/lib/librecarga/servicio';

const company = 'demo_ci';
const uuid = 'A0000000-0000-4000-8000-000000000001';
function service(rows: Record<string, unknown[]>) {
  const calls: URL[] = [];
  const db = createClient<Database, 'public'>('http://127.0.0.1:9', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: Object.assign(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        calls.push(url);
        const table = url.pathname.split('/').pop()!;
        const page = rows[table];
        if (!page) return Response.json({ message: 'Sin acceso' }, { status: 403 });
        return Response.json(page.slice(Number(url.searchParams.get('offset')), Number(url.searchParams.get('offset')) + 1000));
      }, { preconnect: () => {} }),
    },
  });
  return { db, calls };
}

test('equivalencias paginadas y segmentos pertenecen a la empresa activa', async () => {
  const keys = Array.from({ length: 1001 }, (_, i) => ({ key: 'mode:' + i }));
  const { db, calls } = service({
    lc_mapping_options: keys, accounts: [], third_parties: [], lc_mappings: [{ company_id: company, key: 'mode:0', account_id: null, segment_id: null }],
    business_segments: [{ id: 'mar', code: 'M', name: 'Marítimo', is_active: false }],
  });
  expect(await mappingOptions(company, db)).toEqual(keys.map(row => row.key));
  const { segments, mappings } = await catalog(company, db);
  expect(segments).toEqual([{ id: 'mar', code: 'M', name: 'Marítimo', isActive: false, companyId: company }]);
  expect(mappings).toEqual([{ company_id: company, key: 'mode:0', account_id: null, segment_id: null }]);
  expect(calls.length).toBe(6);
  for (const url of calls) expect(url.searchParams.get('company_id')).toBe('eq.' + company);
});

test('REP del proveedor exige UUID válido, empresa, vigencia y vínculo con la factura', async () => {
  const doc = { fecha: '2026-11-12T09:00:00', total: '80.75', moneda: 'USD' };
  const { db, calls } = service({ cfdi_documents: [
    { ...doc, uuid: 'directo', uuid_relacionado: uuid.toLowerCase() },
    { ...doc, uuid: 'varios', related_docs: [{ idDocumento: 'otro' }, { idDocumento: uuid }] },
    { ...doc, uuid: 'ajeno', uuid_relacionado: 'otro' },
  ] });
  expect(await repCandidates(company, 'incompleto', db)).toEqual([]);
  expect(calls).toHaveLength(0);
  expect(await repCandidates(company, uuid, db)).toEqual(['directo', 'varios'].map(id => ({
    uuid: id, date: '2026-11-12', amount: 80.75, currency: 'USD',
  })));
  expect(calls).toHaveLength(1);
  expect(Object.fromEntries(calls[0]!.searchParams)).toMatchObject({
    company_id: 'eq.' + company, direction: 'eq.RECIBIDO', tipo_comprobante: 'eq.P',
    status_sat: 'eq.VIGENTE', poliza_id: 'is.null',
  });
});

test('un catálogo denegado no se presenta como catálogo vacío', async () => {
  const { db } = service({});
  await expect(mappingOptions(company, db)).rejects.toThrow('Sin acceso');
});
