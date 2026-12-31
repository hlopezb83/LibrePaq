import { comprobarDevolucion } from './acuse-reconstruccion';
import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import * as pilot from '../src/lib/rebuild-year';
import {canAssign,loadFees,matchSteps,readFees,sendMatch,totals,type MatchView} from '../src/lib/rebuild-fee-match';
import {reservedFeeAccount} from '../src/lib/rebuild-payment-fee';
import {MesaComisiones} from '../src/views/reconstruccion/ConciliacionComisiones';
import {withLocalQueries} from './supabase-lecturas-locales';

const uid=()=>crypto.randomUUID();
const book=uid(),actor=uid(),request=uid(),bankId=uid(),digest='a'.repeat(64);
const d={id:'xml',uuid:uid(),day:'2026-10-31',issuer:'BAN010101AAA',name:'Banco simulado',folio:'100',
  digest,base:'17.00',vat:'1.60',items:[{n:1,description:'Comisión bancaria',base:'10.00',vat:'1.60'},
    {n:2,description:'Comisión bancaria',base:'7.00',vat:'0.00'}]};
const fees=['5.00','5.00','7.00'].map((amount,i)=>{
  const vat=i===2?'0.00':'0.80';
  return {packet:uid(),document:uid(),line:uid(),digest:'sha256:'+String(i).repeat(64),
    day:'2026-10-12',bank:'Banco simulado',label:'Cuenta 1122 · Ref '+i,currency:'MXN' as const,
    amount,vat,amountMxn:amount,vatMxn:vat,valid:true,bankId};
});
const base:MatchView={company:'lab',year:2026,simulation:true,permission:'prepare',owner:false,book,fees,
  invoices:[d],revision:0,history:[],links:[],pending:null,blocked:false,excluded:0,watchPending:[d.id],digest};
const reason='Cotejé los conceptos contra los cargos del estado.';
const picks=fees.map((f,i)=>({packet:f.packet,n:i===2?2:1}));
const event={request,packet:request,actor,step:'prepare' as const,revision:1,reason,
  at:'2026-11-01T02:00:00Z',release:false,uuid:d.uuid,count:1};
const detail={invoice:d,items:[{fee:fees[0]!,n:1}]};
const pending:MatchView={...base,revision:1,permission:'review',history:[event],
  pending:{packet:request,reason,detail,mine:false,stale:false}};
const linked:MatchView={...base,links:[{packet:request,detail,valid:true}],revision:2,
  history:[{...event,step:'approve',request:uid(),actor:uid(),revision:2},event]};
const html=(x:MatchView)=>renderToStaticMarkup(<MesaComisiones x={x} send={()=>{throw Error('No ejecutar');}}/>);

test('Se puede cotejar en etapas sin exceder las bases ni el IVA de cada concepto',()=>{
  expect(readFees(linked,base)).toEqual(linked);
  expect(totals(linked,d).map(i=>[i.leftBase,i.leftVat])).toEqual([[500n,80n],[700n,0n]]);
  expect(canAssign(base,d,picks)).toBe(true);
  expect(canAssign(linked,d,picks)).toBe(false);
  expect(canAssign(linked,d,picks.slice(1))).toBe(true);
  expect(totals(linked,d,picks.slice(1)).every(i=>!i.leftBase && !i.leftVat)).toBe(true);
  for(const delta of [{day:'2026-09-30'},{bankId:uid()},{valid:false},{vatMxn:'0.79'},{amountMxn:'5.01'}]){
    const x={...linked,fees:fees.map((f,i)=>i===1?{...f,...delta}:f)};
    expect(canAssign(x,d,picks.slice(1))).toBe(false);
  }
  expect(canAssign(linked,{...d,issuer:'OTR010101AAA',uuid:uid()},picks.slice(1))).toBe(false);
  expect(canAssign(linked,d,[picks[1]!,picks[1]!])).toBe(false);
  expect(canAssign(base,d,[{...picks[2]!,n:1}])).toBe(false);
  expect(canAssign(base,d,[{...picks[0]!,n:3}])).toBe(false);
  expect(canAssign(base,d,[])).toBe(false);
});
test('Lectura, aprobación independiente y devolución de un cotejo obsoleto',()=>{
  expect(matchSteps(readFees(pending,base))).toEqual(['approve','reject']);
  expect(matchSteps({...pending,pending:{...pending.pending!,mine:true}})).toEqual([]);
  expect(matchSteps({...pending,permission:'read'})).toEqual([]);
  expect(matchSteps({...base,owner:true})).toEqual([]);
  const stale={...pending,invoices:[],pending:{...pending.pending!,stale:true}};
  expect(matchSteps(readFees(stale,base))).toEqual(['reject']);
  expect(html(stale)).toContain('Devolver');
  expect(html(stale)).not.toContain('feeVerified');
  expect(html(pending)).toContain('Verifiqué el RFC');
  expect(html(linked)).toContain('Concepto 1 · Acuse '+request.slice(-8));
  expect(html({...linked,permission:'read'})).not.toContain('Retirar vínculo');
  expect(html({...linked,links:[{...linked.links[0]!,valid:false}]})).toContain('Vínculo en revisión');
  expect(html(base)).toContain('últimas 24 horas');
  expect(html({...base,invoices:[],watchPending:[]})).toContain('un contador con permiso de escritura puede importarlo');
  for(const other of [{book:uid()},{company:'otro'},{year:2027},{revision:1},{simulation:false},
    {invoices:[{...d,vat:'1.61'}]},{invoices:[d,d]},{fees:[fees[0],fees[0]]}])
    expect(()=>readFees({...base,...other},base)).toThrow();
  expect(()=>readFees({...pending,invoices:[]},base)).toThrow();
});
test('El envío incluye identificadores y decisión, sin bases, IVA ni partidas del navegador',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  let calls=0;
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_fees');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      calls++;
      if(p_action==='list'){expect(p_data).toEqual({book});return Response.json(base);}
      expect(p_action).toBe('prepare');
      expect(p_data).toEqual({book,revision:0,digest,reason,verified:true,request:p_data.request,invoice:'xml',items:picks});
      return Response.json({company:base.company,year:base.year,simulation:true,book,revision:1,
        packet:p_data.request,request:p_data.request,step:p_action});
    },async()=>{
      const x=await loadFees(base);
      const cmd={invoice:d.id,items:picks.map(p=>({...p,base:'99'}))};
      expect((await sendMatch(x,'prepare',reason,true,cmd)).revision).toBe(1);
      await expect(sendMatch(x,'prepare',reason,false,cmd)).rejects.toThrow();
      await expect(sendMatch({...x,permission:'read'},'prepare',reason,true,cmd)).rejects.toThrow();
      await expect(sendMatch(x,'approve',reason,true)).rejects.toThrow();
      expect(calls).toBe(2);
    });
  }finally{enabled.mockRestore();}
});
test('Las comisiones quedan reservadas para el desglose incluso en auxiliares con otro código',()=>{
  expect(reservedFeeAccount({code:'601-01-005'})).toBe(true);
  expect(reservedFeeAccount({code:'601-01-053',group:'701.10'})).toBe(true);
  expect(reservedFeeAccount({code:'601-01-003',group:'601.20'})).toBe(false);
});

test('Devolver cotejo respeta permisos y valida el acuse completo', () =>
  comprobarDevolucion(pending, motivo => sendMatch(pending, 'reject', motivo, false),
    'Revisa el cotejo, el libro activo y los permisos del despacho.'));
