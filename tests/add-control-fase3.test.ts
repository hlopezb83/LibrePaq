import { test, expect } from 'bun:test';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { buildAddPosting, readAddPayments } from '../src/shared/engine/add-posting';
import { buildConcentratedBatchGroups, getCfdiAccountingDate } from '../src/shared/engine/auto-poliza-batch';
import { buildConcentratedEntries } from '../src/lib/supabase/supabase-concentrated-entries';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-document';
import { verifyCfdiBatch } from '../supabase/functions/sat-status-verify/cfdi-status-service';
import { makeCfdi } from './cfdi-escenarios';

const accounts = BASE_COMPANY_ACCOUNTS.map(a => ({
  ...a, id:'a-'+a.code, companyId:'comp-1',
  currency:a.code==='102-01-002' ? 'USD' as const : a.currency
}));
const mxn = { counterAccountCode: '102-01-001' };
const usd = { counterAccountCode: '102-01-002' };
const node=(amount:number,day='2026-09-25',currency='MXN',tc=1) =>
  `<pago20:Pago FechaPago="${day}T09:00:00" MonedaP="${currency}" Monto="${amount}" TipoCambioP="${tc}"/>`;
const rep=(payments:string) => makeCfdi({
  tipoComprobante:'P', fecha:'2026-10-02', fechaPago:'2026-09-25', direction:'EMITIDO', total:1160,
  xmlRaw:'<cfdi:Comprobante><cfdi:Complemento><pago20:Pagos>'+payments+'</pago20:Pagos></cfdi:Complemento></cfdi:Comprobante>'
});

test('Se bloquea un banco ambiguo, inexistente o de otra moneda, sin afectar PPD',()=>{
  const doc=makeCfdi({});
  expect(()=>buildAddPosting(doc,accounts,{})).toThrow(/selecciona el banco/);
  expect(buildAddPosting(doc,accounts,{},false).isBalanced).toBe(true);
  expect(()=>buildAddPosting(doc,accounts,{counterAccountCode:'102-otra'})).toThrow(/no está disponible/);
  expect(()=>buildAddPosting(doc,accounts,usd)).toThrow(/conversión/);
  expect(buildAddPosting({...doc,metodoPago:'PPD'},accounts,{}).movements.some(m=>m.accountCode.startsWith('102'))).toBe(false);
  expect(buildAddPosting(doc,accounts,mxn).isBalanced).toBe(true);
});

test('Cada nodo compatible conserva importe original, pago, paridad y contravalor en individual y concentrado',()=>{
  const document=rep(node(20,undefined,'USD',19)+node(39,undefined,'USD',20));
  const plan=buildAddPosting(document,accounts,usd);
  const bank=plan.movements.filter(m=>m.accountCode===usd.counterAccountCode);
  expect(bank.map(m=>[m.cargo,m.cargoMe,m.tipoCambio])).toEqual([[380,20,19],[780,39,20]]);
  expect(plan.isBalanced).toBe(true);
  expect(()=>buildAddPosting(document,accounts,mxn)).toThrow(/conversión/);
  const item={cfdi:document,plan,accountingDate:'2026-09-25',year:2026,period:9,counterpartyRfc:'PRUEBA'};
  for (const mode of ['BY_DAY','BY_RFC'] as const) {
    const group=buildConcentratedBatchGroups([item,item],mode)[0]!;
    const {movRows}=buildConcentratedEntries('comp-1',group);
    const rows=movRows.filter(m=>m.account_code===usd.counterAccountCode);
    expect(rows.map(m=>[m.cargo,m.cargo_me,m.tipo_cambio])).toEqual([[380,20,19],[780,39,20]]);
  }
  const next = {...item,accountingDate:'2026-09-26',cfdi:{...document,id:'other',uuid:'other'}};
  expect(buildConcentratedBatchGroups([item,next],'BY_RFC')).toHaveLength(2);
  expect(buildConcentratedBatchGroups([item,next],'BY_RFC',false)).toHaveLength(1);
});

test('Concentrar conserva orden, documento y segmento por partida. Fuera del piloto omite la divisa', () => {
  const cfdi = { ...rep(node(60, undefined, 'USD', 19)), total:1140 };
  const plan = buildAddPosting(cfdi, accounts, usd);
  const group = buildConcentratedBatchGroups([{cfdi, plan, accountingDate:'2026-09-25', year:2026,
    period:9, counterpartyRfc:'FLETE'}], 'BY_DAY')[0]!;
  const first = group.movements[0]!;
  group.cfdiUuids = ['A', 'B'];
  group.movements = [
    { ...first, cfdiUuid:'B', cargo:0, abono:1140, cargoMe:null, abonoMe:60, tipoCambio:19 },
    { ...first, cfdiUuid:'A', cargo:1140, abono:0, cargoMe:60, abonoMe:0, tipoCambio:undefined, concepto:'' }
  ];
  for (const pilot of [true, false]) {
    const { polizaId, movRows, pcRows } = buildConcentratedEntries('empresa', group, ' norte ', pilot);
    expect(pcRows.map(r => [r.company_id, r.poliza_id, r.cfdi_uuid])).toEqual([
      ['empresa', polizaId, 'A'], ['empresa', polizaId, 'B']
    ]);
    expect(movRows.map(r => [r.id, r.poliza_id, r.business_segment_id, r.cfdi_uuid, r.cargo, r.abono])).toEqual([
      ['mov_' + polizaId + '_1', polizaId, 'norte', 'B', 0, 1140],
      ['mov_' + polizaId + '_2', polizaId, 'norte', 'A', 1140, 0]
    ]);
    expect(movRows[1]!.concepto).toBe(group.concepto);
    if (pilot) {
      expect(movRows[0]).toMatchObject({ cargo_me:null, abono_me:60, tipo_cambio:19 });
      expect(movRows[1]).toMatchObject({ cargo_me:60, abono_me:0 });
      expect(movRows[1]).not.toHaveProperty('tipo_cambio');
    } else for (const row of movRows) {
      for (const key of ['cargo_me','abono_me','tipo_cambio']) expect(row).not.toHaveProperty(key);
    }
  }
});

test('Faltantes, fechas contradictorias, divisas mixtas o diferencias monetarias impiden generar',()=>{
  for (const raw of ['',node(1160,'2026-09-30'),node(600)+node(560,'2026-09-26'),
    node(580)+node(29,undefined,'USD',20),node(58,undefined,'USD',0),node(1160.01),
    node(1160).replace('FechaPago','Otro'),node(1160).replace('MonedaP','Otra')]) {
    expect(()=>buildAddPosting(rep(raw),accounts,mxn)).toThrow();
  }
});

test('Reproducción sintética de diferencias de fecha y tres REP con múltiples pagos',()=>{
  let otherMonth=0,otherDay=0;
  for (const [emission,paid,count] of [[10,7,2],[10,8,1],[10,9,26],[9,8,8],[10,10,41]] as const) {
    for (let i=0;i<count;i++) {
      const day=`2026-${String(paid).padStart(2,'0')}-01`;
      const cfdi=mapSupabaseCfdi({tipo_comprobante:'P',fecha:`2026-${String(emission).padStart(2,'0')}-02`,
        moneda:'MXN',total:1160,xml_raw:rep(node(1160,day)).xmlRaw});
      expect(getCfdiAccountingDate(cfdi)).toBe(day);
      expect(readAddPayments(cfdi)[0]?.day).toBe(day);
      if (cfdi.fecha.slice(0,7)!==day.slice(0,7)) otherMonth++;
      else if (cfdi.fecha!==day) otherDay++;
    }
  }
  expect([otherMonth,otherDay]).toEqual([37,41]);
  let cents=0;
  for(const [n,total] of [[4,271440],[5,153120],[3,264480]] as const){
    const doc={...rep(node(total/n/100).repeat(n)),total:total/100};
    const parts=readAddPayments(doc);
    expect(parts).toHaveLength(n);
    cents+=parts.reduce((sum,entry)=>sum+entry.mxn,0);
  }
  expect(cents).toBe(689040);
});

test('SAT rechaza código negativo o ausente, pérdida de red y falta de confirmación transaccional',async()=>{
  const original=globalThis.fetch;
  try {
    for (const mode of ['negative','missing','network','empty','rejected','valid']) {
      const calls:string[]=[];
      const client={
        from(table:string){
          const q={
            select:()=>q,eq:()=>q,in:()=>q,
            then(resolve:(r:unknown)=>void){
              resolve({data:table==='cfdi_documents'?[{id:'x',uuid:'11111111-1111-4111-8111-111111111111',
                emisor_rfc:'AAA010101AAA',receptor_rfc:'BBB010101BBB',tipo_comprobante:'P',status_sat:'VIGENTE',
                fecha:'2026-10-02',total:1160,poliza_id:'p'}]:[],error:null});
            }
          };
          return q;
        },
        async rpc(name:string){
          calls.push(name);
          return {data:name==='sat_prepare_manual'?'manual':mode==='empty'?null:mode!=='rejected',error:null};
        }
      };
      globalThis.fetch=(async()=>{
        if(mode==='network') throw Error('Fallo simulado');
        const code=mode==='missing'?'':`<a:CodigoEstatus>${mode==='negative'?'N':'S'} - Prueba</a:CodigoEstatus>`;
        return new Response(`<s:Envelope>${code}<a:Estado>Cancelado</a:Estado></s:Envelope>`);
      }) as unknown as typeof fetch;
      const result=await verifyCfdiBatch(client as unknown as Parameters<typeof verifyCfdiBatch>[0],{
        companyId:'prueba',items:[{cfdiId:'x'}]
      });
      if(!result.ok)throw Error('Faltan los resultados');
      expect(result.summary.verified).toBe(mode==='valid'?1:0);
      expect(result.results[0]?.evidenceSaved===true).toBe(mode==='valid');
      expect(calls.length).toBe(['network','negative','missing'].includes(mode)?1:2);
    }
  } finally {globalThis.fetch=original;}
});
