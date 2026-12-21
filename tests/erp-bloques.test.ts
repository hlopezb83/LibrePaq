import { fetchDespachoMonitorCloud } from '../src/lib/supabase/supabase-despacho-monitor-cloud';
import { buildDespachoMonitorRowsFromSource } from '../src/lib/despacho-monitor-light';
import { monitorBatches } from '../src/lib/supabase/supabase-monitor-batches';
import { company as sample } from './fiscal-bancos-escenarios';
import { expect, test, spyOn } from 'bun:test';
import { afterTyping } from '../src/lib/search-request';
import { api } from '../src/server/api';
import { db, ensureDatabaseInitialized } from '../src/server/db';
import { getMonitorCounts, localVault } from '../src/lib/api/vault.api';
import { setApiAuthUser } from '../src/lib/api/api-helpers';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { defaultVaultQuery, orderVaultRows, vaultBlock } from '../src/shared/vault-query';
import { orderJournal, type JournalQuery } from '../src/shared/journal-query';
import { monthSql } from '../scripts/perf/month';
import { filterCfdis, computeCfdiTotals } from '../src/lib/services/cfdi-filter';
import { getCfdiDocuments } from '../src/server/repositories/cfdi-documents';
import { computeNextCfdiSelection } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import { getPolizas } from '../src/server/repositories/polizas-read';
import { supabase } from '../src/lib/supabase';
import { supabaseVault } from '../src/lib/supabase/supabase-vault';
import { fetchPolizaCfdisMap } from '../src/lib/supabase/supabase-polizas-mappers';

test('Despacho calcula las alertas de la demo y respeta los conteos del servidor sin descargar la bóveda', async () => {
  const company = (await guestDemoApi.getCompanies())[0]!;
  const doc = (await guestDemoApi.getCfdis(company.id))[0]!;
  const pending = { ...doc, polizaId: null, statusSat: 'VIGENTE' as const, tipoComprobante: 'I' as const, total: 100 };
  let reads = 0;
  const source = {
    ...guestDemoApi,
    async getCfdis() {
      reads++;
      return [pending, { ...pending, polizaId: 'p1' }, { ...pending, total: 0, subtotal: 0 }, { ...pending, tipoCambioInvalido: true },
        { ...pending, statusSat: 'CANCELADO' as const }, { ...pending, tipoComprobante: 'T' as const }];
    }
  };
  const [fallback] = await buildDespachoMonitorRowsFromSource([company], source);
  expect(fallback?.pendingCfdisCount).toBe(1);
  const [aggregate] = await buildDespachoMonitorRowsFromSource([company], {
    ...source, getMonitorCounts: async () => ({ total: 500, pending: 496 })
  });
  expect(aggregate?.pendingCfdisCount).toBe(496);
  expect(aggregate?.dia17Ready).toBe(true);
  expect(reads).toBe(1);
});

const journal: JournalQuery = {year:2026,month:10,from:10,to:10,kind:'ALL',origin:'ALL',search:'',min:null,max:null,target:null};
const filters=defaultVaultQuery(2026,10);
const company='perf_500';
const counts = ['pending','documents','journals','accounts','bank'] as const;

test('SQLite y HTTP concilian el resultado completo, las ventanas y la selección entre bloques',async()=>{
  ensureDatabaseInitialized();
  expect(db.query<{file:string}, []>('PRAGMA database_list').get()?.file).toBe('');
  db.exec(monthSql(500,false).replace('BEGIN;','SAVEPOINT blocks;').replace('COMMIT;',''));
  const raw=globalThis.fetch;
  setApiAuthUser({id:'perf'});
  globalThis.fetch=Object.assign(async(input: RequestInfo|URL, init?:RequestInit) => {
    const u = new URL(String(input),'http://localhost');
    expect(u.hostname).toBe('localhost');
    return api.request(u.toString(),init);
  },raw);
  try{
    db.exec("UPDATE cfdi_documents SET tipo_comprobante='P',fecha_pago='2026-09-30' WHERE id='perf_500-c1'");
    db.exec("UPDATE cfdi_documents SET tipo_cambio_invalido=1 WHERE id='perf_500-c2'");
    const docs=getCfdiDocuments(company);
    for(const f of [filters,{...filters,scope:'ALL' as const},{...filters,tab:'PENDING' as const,method:'PPD' as const},
        {...filters,search:'Emisor 55',kind:'I' as const},{...filters,sort:'total' as const,dir:'asc' as const,search:'A-5'},
        {...filters,status:'CANCELADO' as const},{...filters,search:'vacío'}]){
      const expected=filterCfdis(docs,f.tab,f.kind,f.search,f.scope,'2026-10',f.method,f.status,f.payment);
      const result=await localVault.getVaultIndex(company,f);
      expect(result).toMatchObject({month:499,year:500,invalid:1});
      expect(result.totals).toEqual(computeCfdiTotals(expected));
      expect(new Set(result.ids)).toEqual(new Set(expected.map(d=>d.id)));
    }
    const index=await localVault.getVaultIndex(company,filters);
    const end=index.ids.slice(390,430);
    const page=await localVault.getVaultRows(company,end,true);
    expect(page.map(d=>d.id)).toEqual(end);
    expect(page[0]?.xmlRaw).toContain('Comprobante');
    const first=index.ids[1]!, last=index.ids[401]!;
    const selection=computeNextCfdiSelection(new Set([first]),page,last,first,true,index.ids);
    expect(selection).toEqual(new Set(index.ids.slice(1,402)));
    expect(computeNextCfdiSelection(selection,page,last,last,false,index.ids).size).toBe(400);
    expect(()=>orderVaultRows('otra',end,page)).toThrow();
    expect(vaultBlock.safeParse(index.ids).success).toBe(false);
    expect(getPolizas(company,2026,10,[])).toEqual([]);
    const pol=await localVault.getJournalIndex(company,{...journal,search:'Prueba 2'});
    expect(pol.ids).toHaveLength(11);
    expect(pol.first?.map(row => row.id)).toEqual(pol.ids);
    expect((await localVault.getJournalIndex(company, { ...journal, from: 1 })).ids).toHaveLength(50);
    expect(pol.totals).toEqual({cargos:1276,abonos:1276});
    const rows=await localVault.getJournalRows(company,pol.ids);
    expect(rows.map(p=>p.id)).toEqual(pol.ids);
    expect(()=>orderJournal('otra',pol.ids,rows)).toThrow();
    const target={companyId:company,period:10,id:pol.ids[0]!};
    expect((await localVault.getJournalIndex(company,{...journal,target})).ids).toEqual([target.id]);
    expect(await getMonitorCounts(company)).toEqual({total:500,pending:495});
    const metrics=await Promise.all(counts.map(k=>localVault.getWorkspaceCount(company,k,2026,10)));
    expect(metrics).toEqual([494,500,50,3,0]);
    for(const url of ['vault/index','vault/rows','journal/index','journal/rows','workspace/monitor','workspace/count']){
      expect((await fetch('/api/'+url+'?companyId='+company,{headers:{'X-User-Id':'perf'}})).status).toBe(url === 'workspace/monitor' ? 200 : 400);
      expect((await fetch('/api/'+url+'?companyId='+company,{headers:{'X-User-Id':'otra'}})).ok).toBe(false);
    }
    await expect(localVault.getVaultRows(company,['falta'])).rejects.toThrow();
    expect(index.first).toBeUndefined();
    db.exec(monthSql(500, false, 1).replace('BEGIN;', '').replace('COMMIT;', ''));
    const short = await localVault.getVaultIndex('split_500_1', filters);
    expect(short.ids).toHaveLength(125);
    expect(short.first?.map(row => row.id)).toEqual(short.ids.slice(0, 100));
    expect(short.first).toEqual(await localVault.getVaultRows('split_500_1', short.ids.slice(0, 100)));
    expect(short.totals).toEqual(computeCfdiTotals(getCfdiDocuments('split_500_1')));
  } finally {
    globalThis.fetch=raw;setApiAuthUser(null);
    db.exec('ROLLBACK TO blocks;RELEASE blocks;');
  }
});

test('La demo permite leer índices, filas y contadores sin conexión',async()=>{
  const c=(await guestDemoApi.getCompanies())[0]!;
  const docs=await guestDemoApi.getCfdis(c.id);
  const y=Number(docs[0]!.fecha.slice(0,4));
  const index=await guestDemoApi.getVaultIndex(c.id,{...filters,year:y,scope:'ALL'});
  expect(index.ids.length).toBeGreaterThan(0);
  expect((await guestDemoApi.getVaultRows(c.id,index.ids.slice(0,1)))[0]!.id).toBe(index.ids[0]!);
  const all=await guestDemoApi.getPolizas(c.id);
  const p=await guestDemoApi.getJournalIndex(c.id,{...journal,from:1,to:13,year:all[0]!.ejercicio});
  expect((await guestDemoApi.getJournalRows(c.id,p.ids.slice(0,1)))[0]!.id).toBe(p.ids[0]!);
  for(const m of counts)expect(await guestDemoApi.getWorkspaceCount(c.id,m,y,10)).toBeGreaterThanOrEqual(0);
});

test('El adaptador de nube valida la respuesta, identifica la empresa y falla si se pierde una página',async()=>{
  if(!supabase)throw Error('Se requiere el cliente simulado de CI');
  const index={ids:['v'],year:1,month:1,issued:1,received:0,pending:['v'],invalid:0,cancelled:[],
    totals:{subtotal:10,iva:1.6,total:11.6,retenciones:0}};
  const pol={ids:['p'],total:1,linked:0,totals:{cargos:10,abonos:10},last:{},types:{},periods:{}};
  let fail=false;
  let preview: object = {};
  const rpc=spyOn(supabase,'rpc').mockImplementation(((name:string)=>({data:name==='erp_count'?1:
    name==='erp_journal_rows'?[{id:'p',company_id:company,folio:1,tipo:'DIARIO',poliza_movements:[],poliza_cfdis:[]}]:
    name==='erp_journal_index'?pol:{ ...index, ...preview },error:fail?Error('rechazado'):null})) as never);
  const from=spyOn(supabase,'from').mockImplementation(((table:string)=>{
    const data=table==='polizas'?[{id:'p',company_id:company,folio:1,tipo:'DIARIO',poliza_movements:[]}]:
      table==='poliza_cfdis'?[]:[{id:'v',uuid:'F',company_id:company,fecha:'2026-10-01',tipo_comprobante:'I',xml_raw:'<doc/>'}];
    const query={data,error:fail?Error('rechazado'):null,select:()=>query,eq:()=>query,in:()=>query,order:()=>query,range:()=>query};
    return query;
  }) as never);
  try{
    expect(await supabaseVault.getWorkspaceCount(company,'pending',2026,10)).toBe(1);
    expect(await supabaseVault.getVaultIndex(company,filters)).toEqual(index);
    preview = { first: [{id:'v',uuid:'F',company_id:company,fecha:'2026-10-01',tipo_comprobante:'I'}] };
    expect((await supabaseVault.getVaultIndex(company,filters)).first?.[0]?.id).toBe('v');
    preview = { first: [{id:'v',company_id:'otra'}] };
    await expect(supabaseVault.getVaultIndex(company,filters)).rejects.toThrow('otra empresa');
    expect(await supabaseVault.getJournalIndex(company,journal)).toEqual(pol);
    expect((await supabaseVault.getJournalRows(company,['p']))[0]?.id).toBe('p');
    for(const xml of [true,false])expect((await supabaseVault.getVaultRows(company,['v'],xml))[0]?.id).toBe('v');
    fail=true;
    await expect(supabaseVault.getVaultRows(company,['v'])).rejects.toThrow();
    await expect(supabaseVault.getJournalRows(company,['p'])).rejects.toThrow();
    await expect(supabaseVault.getJournalIndex(company,journal)).rejects.toThrow();
    await expect(supabaseVault.getWorkspaceCount(company,'accounts',2026,10)).rejects.toThrow();
    await expect(fetchPolizaCfdisMap(['p'],true)).rejects.toThrow();
  } finally {rpc.mockRestore();from.mockRestore();}
});

test('Cambiar de búsqueda o empresa durante la espera evita solicitar datos obsoletos', async () => {
  let calls = 0;
  const load = async () => ++calls;
  const ctrl = new AbortController();
  expect(await afterTyping('', ctrl.signal, load)).toBe(1);
  const previous = afterTyping('ABC', ctrl.signal, load);
  ctrl.abort(new Error('Otra empresa'));
  await expect(previous).rejects.toThrow('Otra empresa');
  expect(await afterTyping('DEF', new AbortController().signal, load)).toBe(2);
});

test('Monitor avanza por identificador, acumula las páginas y rechaza un cursor estancado', async () => {
  if (!supabase) throw Error('Falta el cliente local');
  const docs = Array.from({length: 1000}, (_, i) => ({
    id: 'id' + i, company_id: 'a', fecha: '2026-10-15', tipo_comprobante: 'I', direction: 'EMITIDO',
    metodo_pago: 'PUE', subtotal: 100, total: 116, iva_trasladado: 16
  }));
  let repeat = false, foreign = false;
  let historical = '';
  const cursors: string[] = [];
  const from = spyOn(supabase,'from').mockImplementation((() => {
    let cursor = '';
    const query = {
      select: () => query, in: () => query, gte: () => query, order: () => query,
      or: (filter: string) => { historical = filter; return query; },
      gt: (_key: string, value: string) => { cursor = value; cursors.push(cursor); return query; },
      range: () => ({ error: null, data: !cursor || repeat ? docs :
        [{...docs[0],id:'z',company_id:foreign ? 'externa' : 'a'}] })
    };
    return query;
  }) as never);
  try {
    const firms = [{...sample,id:'a',currentYear:2026,currentPeriod:10}];
    const values = await monitorBatches(supabase,firms,2026);
    expect(values.get('a')?.monthCfdisCount).toBe(1001);
    expect(values.get('a')?.ivaTrasCents).toBe(1601600);
    expect(cursors).toEqual(['id999']);
    expect(historical).toBe('');
    await monitorBatches(supabase, firms, 2026, true);
    expect(historical).toContain('poliza_id.is.null');
    expect(historical).toContain('validacion_efos.ilike.*DEFINITIVO*');
    repeat = true;
    await expect(monitorBatches(supabase,firms,2026)).rejects.toThrow('no avanzó');
    repeat = false;
    foreign = true;
    await expect(monitorBatches(supabase,firms,2026)).rejects.toThrow('otra empresa');
  } finally { from.mockRestore(); }
});

test('Monitor mantiene el histórico y el mes al faltar la RPC o la empresa en su respuesta', async () => {
  if (!supabase) throw Error('Falta el cliente local');
  const company = { ...sample, id: 'a', currentYear: 2026, currentPeriod: 10 };
  const oldDoc = { id: '1', company_id: 'a', fecha: '2025-05-11', tipo_comprobante: 'I', direction: 'EMITIDO',
    metodo_pago: 'PPD', subtotal: 100, total: 116, iva_trasladado: 16, validacion_efos: 'Estatus definitivo' };
  const invalid = { ...oldDoc, id: '2', fecha: '2026-10-01', tipo_cambio_invalido: true, validacion_efos: null };
  let failure = false;
  const spy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith('/rpc/get_despacho_monitor_summary') && failure) {
      return Response.json({ message: 'Fallo local' }, { status: 503 });
    }
    if (url.pathname.endsWith('/cfdi_documents')) {
      return Response.json(url.searchParams.has('or') ? [oldDoc, invalid] : [invalid]);
    }
    return Response.json([]);
  }, { preconnect: fetch.preconnect }));
  try {
    for (failure of [false, true]) {
      const [row] = await fetchDespachoMonitorCloud([company], supabase);
      expect(row).toMatchObject({ pendingCfdisCount: 1, monthCfdisCount: 1, efosAlertsCount: 1, ivaNetoAPagar: 0 });
    }
  } finally {
    spy.mockRestore();
  }
});
