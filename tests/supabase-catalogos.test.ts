import { expect, test } from 'bun:test';
import { segmentsTemplatesClient as catalog } from '../src/lib/supabase/supabase-segments-templates';
import { withLocalQueries } from './supabase-lecturas-locales';

const companyId = 'empresa';
const template = { companyId, name: 'Plantilla', tipo: 'DIARIO' as const, conceptoDefault: 'Operación', movementsJson: [] };
const segment = { companyId, code: ' mar ', name: ' Marítimo ', parentId: 'logística' };

test('el catálogo en la nube conserva estado, empresa y segmento superior', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: new URL('http://127.0.0.1:9/?cloud=true'),
  } });
  const writes: URL[] = [];
  try {
    await withLocalQueries((url,init) => {
      if (url.pathname.endsWith('/companies')) return Response.json([]);
      const id = url.searchParams.get('id')?.slice(3);
      const raw = { id:'s1', company_id:companyId, name:'Plantilla', code:'MAR', movements_json:'[]', is_active:false };
      if (init?.method === 'GET') return Response.json([raw]);
      writes.push(url);
      return Response.json({ id, ...JSON.parse(String(init?.body ?? '{}')) });
    }, async () => {
      expect((await catalog.listPolizaTemplates(companyId))[0]?.movementsJson).toEqual([]);
      const p = await catalog.createPolizaTemplate(template);
      expect(p.companyId).toBe(companyId);
      expect((await catalog.updatePolizaTemplate(p.id, { ...template,name:'Nueva' })).name).toBe('Nueva');
      expect((await catalog.deletePolizaTemplate(p.id,companyId)).deleted).toBe(true);
      expect((await catalog.listBusinessSegments(companyId))[0]?.isActive).toBe(false);
      const s = await catalog.createBusinessSegment(segment);
      expect([s.code,s.name,s.parentId]).toEqual(['MAR','Marítimo','logística']);
      expect((await catalog.updateBusinessSegment(s.id, { ...segment,isActive:false })).isActive).toBe(false);
      expect((await catalog.deleteBusinessSegment(s.id,companyId)).deleted).toBe(true);
      await expect(catalog.getSegmentFinancialStatements(companyId,2026,12,'s1')).rejects.toThrow('Empresa no encontrada');
      const scoped = writes.filter(url => url.searchParams.has('id'));
      expect(scoped.map(url => url.searchParams.get('company_id'))).toEqual(['eq.empresa','eq.empresa','eq.empresa']);
    });
    await withLocalQueries(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/companies')) return Response.json([{ id: companyId, name: 'Naviera' }]);
      if (pathname.endsWith('/accounts')) {
        expect(q.get('order')).toBe('code.asc');
        expect(q.get('company_id')).toBe('eq.empresa');
        return Response.json([{ id: 'a', company_id: companyId, name: 'Clientes', code: '105-01',
          is_affectable: true, type: 'ACTIVO', nature: 'DEUDORA' }]);
      }
      expect(q.get('polizas.company_id')).toBe('eq.empresa');
      expect(q.get('business_segment_id')).toBe('eq.s1');
      return Response.json([{ account_id: 'a', poliza_id: 'p', cargo: 125.04, abono: 0, business_segment_id: 's1',
        polizas: { company_id: companyId, ejercicio: 2026, periodo: 12, origin: 'MANUAL' } }]);
    }, async () => {
      const report = await catalog.getSegmentFinancialStatements(companyId, 2026, 12, 's1');
      expect(report.businessSegmentId).toBe('s1');
      expect(report.trialBalance).toMatchObject([
        { id: 'a', periodCharges: 125.04, finalBalance: 125.04 },
        { code: '205-99-999', periodCredits: 125.04, finalBalance: 125.04 },
      ]);
    });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('la instalación local conserva las rutas de plantillas y segmentos y codifica los identificadores', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable:true, value: { location:new URL('http://127.0.0.1:9/') } });
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = Object.assign(async (input:RequestInfo | URL,init?:RequestInit) => {
    calls.push((init?.method ?? 'GET') + ' ' + String(input));
    return Response.json(init?.body ? JSON.parse(String(init.body)) : init?.method === 'DELETE' ? { deleted:true } : []);
  }, { preconnect: () => {} });
  try {
    expect(await catalog.listBusinessSegments(companyId)).toEqual([]);
    expect(await catalog.listPolizaTemplates(companyId)).toEqual([]);
    await catalog.createBusinessSegment(segment);
    await catalog.createPolizaTemplate(template);
    await catalog.updateBusinessSegment('s/1',segment);
    await catalog.updatePolizaTemplate('p/1',template);
    await catalog.deleteBusinessSegment('s/1',companyId);
    await catalog.deletePolizaTemplate('p/1',companyId);
    expect(calls).toHaveLength(8);
    expect(calls.slice(-2)).toEqual([
      'DELETE /api/business-segments/s%2F1?companyId=empresa',
      'DELETE /api/poliza-templates/p%2F1?companyId=empresa',
    ]);
  } finally {
    globalThis.fetch = original;
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
