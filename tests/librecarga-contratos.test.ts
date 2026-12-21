import { expect, test, spyOn } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { getRequiredSupabase } from '../src/lib/supabase';
import type { Database } from '../src/lib/database.types';
import {
  inbox, previousJournal, companyLink, issueCode, revoke, profit, saveMapping, decide,
} from '../src/lib/librecarga/servicio';
import { company, event, context, day } from './librecarga-fixtures';
import type { Company } from '../src/shared/types';

const firm: Company = {
  id: company, name: 'Empresa B', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day,
};

async function withQueries(work: () => Promise<void>, deny = false) {
  const db = getRequiredSupabase();
  const calls: { url: URL; method?: string; body?: string }[] = [];
  const stub = createClient<Database>('http://127.0.0.1:9', 'prueba', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, method: init?.method, body: String(init?.body) });
      if (deny) return Response.json({message:'Denegado'}, {status:403});
      switch (url.pathname.split('/').at(-1)) {
        case 'lc_proposals':
          if (url.searchParams.get('offset') === '25') return Response.json({code:'PGRST103'},{status:416});
          if (url.searchParams.get('id')) return Response.json({ status:'pending', poliza_id:null });
          return Response.json([event('receipt')],{headers:{'Content-Range':'0-0/1'}});
        case 'lc_review': return Response.json({status:'rejected'});
        case 'lc_links': return Response.json([{company_id: company, active:true}]);
        case 'lc_issue_code': return Response.json('codigo-local');
        case 'lc_revoke':
        case 'lc_mappings': return new Response(null,{status:204});
        case 'polizas': {
          const id = url.searchParams.get('id')?.slice(3);
          const fecha = id === 'instant' ? '2026-01-01T00:00:00.000001+00:00' :
            id === 'p1' ? '2026-12-07T12:00:00Z' : '2026-01-01T00:00:00+00:00';
          return Response.json({ id, fecha, ejercicio: id === 'prior' ? 2025 : 2026, periodo: id === 'prior' ? 12 : 1 });
        }
        case 'poliza_movements': return Response.json([{cargo:116,abono:0},{cargo:0,abono:116}]);
        case 'lc_profit': return Response.json([
          { shipment_id:'s', business_segment_id:'seg' }, { shipment_id:'t', business_segment_id:null },
          { shipment_id:'u', business_segment_id:'inactivo' },
        ],{headers:{'Content-Range':'0-2/3'}});
        case 'business_segments': return Response.json([{ id:'seg', code:'M', name:'Marítimo' }]);
        default: throw Error('Ruta sin simular');
      }
    }, {preconnect:()=>{}}) },
  });
  const from = spyOn(db,'from').mockImplementation(stub.from.bind(stub));
  const rpc = spyOn(db,'rpc').mockImplementation(stub.rpc.bind(stub));
  try { await work(); } finally { from.mockRestore(); rpc.mockRestore(); }
  return calls;
}

test('la fecha de la póliza original coincide con el auxiliar y la fecha mínima de reversión', async()=>{
  const calls = await withQueries(async()=>{
    expect((await previousJournal(company,'civil')).pol.fecha).toBe('2026-01-01');
    expect((await previousJournal(company,'prior')).pol.fecha).toBe('2025-12-31');
    expect((await previousJournal(company,'instant')).pol.fecha).toBe('2025-12-31');
    expect((await previousJournal(company,'p1')).pol.fecha).toBe('2026-12-07');
  });
  for (const {url} of calls.filter(c=>c.url.pathname.endsWith('/polizas'))) {
    expect(url.searchParams.get('company_id')).toBe('eq.'+company);
    expect(url.searchParams.get('select')?.split(',')).toEqual(expect.arrayContaining(['ejercicio','periodo','fecha']));
  }
});

test('paginación, empresa, motivo, saldos y equivalencias conservan su alcance', async()=>{
  const calls = await withQueries(async()=>{
    expect((await inbox(company,0,'pending')).count).toBe(1);
    expect(await inbox(company,1,'all')).toEqual({rows:[],count:0});
    expect((await companyLink(company))?.active).toBe(true);
    expect((await previousJournal(company,'p1')).rows).toHaveLength(2);
    const data = await profit(company,0);
    expect(data.count).toBe(3);
    expect(data.rows.map(r=>r.segment)).toEqual(['M · Marítimo','Sin asignar','Segmento no disponible']);
    const mapping = context().mappings[0]!;
    await saveMapping(mapping);
    await saveMapping({...mapping,account_id:null,segment_id:null});
    const p = event('receipt');
    await expect(decide(firm,p,context().options,'reject',' ')).rejects.toThrow('motivo');
    await decide(firm,p,context().options,'reject','  Sin respaldo  ');
    expect(await issueCode(company)).toBe('codigo-local');
    await revoke(company);
  });
  expect(calls[0]!.url.searchParams.get('status')).toBe('eq.pending');
  expect(calls[1]!.url.searchParams.has('status')).toBe(false);
  for(const {url,method,body} of calls) {
    if (url.pathname.includes('/rpc/')) {
      expect(JSON.parse(body!).p_company).toBe(company);
      if (url.pathname.endsWith('lc_review')) expect(JSON.parse(body!)).toMatchObject({
        p_action:'reject', p_event:'e1', p_reason:'Sin respaldo', p_poliza:null, p_movements:[],
      });
    } else if (url.pathname.endsWith('poliza_movements')) {
      expect(url.searchParams.get('poliza_id')).toBe('eq.p1');
    } else if (method==='POST') expect(JSON.parse(body!).company_id).toBe(company);
    else expect(url.searchParams.get('company_id')).toBe('eq.'+company);
  }
  expect(calls.filter(c=>c.method==='DELETE')).toHaveLength(1);
});

test('los errores de consulta o decisión nunca se presentan como una bandeja vacía o una aprobación', async()=>{
  await withQueries(async()=>{
    const results = await Promise.allSettled([
      inbox(company,0,'all'), previousJournal(company,'p1'), companyLink(company),
      saveMapping(context().mappings[0]!), issueCode(company), revoke(company), profit(company,0),
      decide(firm,event('receipt'),context().options,'reject','Sin respaldo'),
    ]);
    for (const result of results) {
      if (result.status !== 'rejected') throw Error('Acción sin permiso');
      expect(result.reason.message).toContain('Denegado');
    }
  },true);
});
