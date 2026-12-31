import { comprobarDevolucion } from './acuse-reconstruccion';
import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {issuerEligible,issuerSteps,loadIssuers,readIssuers,sendIssuer,type IssuerView} from '../src/lib/rebuild-fee-issuers';
import {issuerCovers,readFees,type MatchView} from '../src/lib/rebuild-fee-match';
import * as pilot from '../src/lib/rebuild-year';
import {MesaEmisores} from '../src/views/reconstruccion/EmisoresComisiones';
import {withLocalQueries} from './supabase-lecturas-locales';

const uid=()=>crypto.randomUUID();
const book=uid(),bankId=uid(),packet=uid(),document=uid(),digest='e'.repeat(64),rfc='BAN010101AAA';
const account={bankId,bank:'Banco simulado',currency:'USD' as const,last4:'0012',from:'2026-01-01',to:'2026-12-31',binding:digest};
const support={id:document,kind:'support' as const,label:'Oficio del banco',month:202610,digest:'sha256:'+digest};
const base:IssuerView={company:'lab',year:2026,book,simulation:true,revision:0,digest,blocked:false,permission:'prepare',
  owner:false,accounts:[account],documents:[support],active:[],pending:null,history:[],affected:0};
const cmd={bankId,document,rfc,from:'2026-10-01',to:'2026-10-31'};
const reason='Verifiqué la vigencia y el RFC con el banco.';
const detail={account,support,rfc,from:cmd.from,to:cmd.to};
const event={actor:uid(),packet,request:packet,detail,reason,at:'2026-10-21T12:00:00Z',revision:1,step:'prepare' as const};
const pending:IssuerView={...base,permission:'review',revision:1,pending:{detail,packet,reason,stale:false,mine:false},history:[event]};
const active:IssuerView={...base,revision:2,history:[{...event,step:'approve',revision:2,request:uid(),actor:uid()},event],
  active:[{...detail,packet,valid:true}]};
const render=(x:IssuerView)=>renderToStaticMarkup(<MesaEmisores x={x} send={()=>{throw Error('No enviar');}}/>);

test('La autorización distingue la identidad bancaria, cuenta vigente y evidencia del mismo ejercicio',()=>{
  expect(readIssuers(active,base)).toEqual(active);
  expect(issuerEligible(base,cmd)).toBe(true);
  expect(issuerEligible(active,{revoke:packet})).toBe(true);
  expect(issuerEligible(active,{...cmd,rfc:'NUE010101AAA',from:'2026-11-01',to:'2026-12-31'})).toBe(true);
  expect(issuerEligible(active,{...cmd,rfc:'NUE010101AAA',from:'2026-10-31',to:'2026-12-31'})).toBe(false);
  for(const invalid of [{document:uid()},{bankId:uid()},{rfc:'XEXX010101000'},{rfc:'BAN010231AAA'},
    {from:'2025-12-31'},{to:'2027-01-01'},{from:'2026-12-01'},{to:'2026-02-29'}])
    expect(issuerEligible(base,{...cmd,...invalid})).toBe(false);
  for(const corrupt of [{company:'otro'},{year:2027},{book:uid()},{simulation:false},{accounts:[]},{documents:[]},
    {accounts:[{...account,binding:'1'.repeat(64)}]},{documents:[{...support,month:202510}]},{history:[]}])
    expect(()=>readIssuers({...active,...corrupt},base)).toThrow();
});
test('La baja o una sustitución no reactivan el acuse previo y los perfiles separan la revisión',()=>{
  expect(issuerSteps(readIssuers(pending,base))).toEqual(['approve','reject']);
  expect(issuerSteps({...pending,pending:{...pending.pending!,mine:true}})).toEqual([]);
  expect(issuerSteps({...pending,pending:{...pending.pending!,stale:true}})).toEqual(['reject']);
  expect(issuerSteps({...base,owner:true})).toEqual([]);
  expect(issuerSteps({...base,permission:'read'})).toEqual([]);
  expect(issuerSteps({...base,blocked:true})).toEqual([]);
  expect(render(pending)).toContain('Aprobar emisor');
  expect(render(active)).toContain('Retirar autorización');
  expect(render({...active,permission:'read'})).not.toContain('Retirar autorización');
  const invalid=readIssuers({...active,affected:1,documents:[],active:[{...active.active[0],valid:false}]},base);
  expect(render(invalid)).toContain('Cotejos sin emisor vigente');
  expect(render(invalid)).toContain('Cambió la cuenta');
});
test('La comisión y el CFDI deben coincidir con un solo intervalo, banco, emisor y acuse',()=>{
  const rule={packet,bankId,rfc,from:cmd.from,to:cmd.to};
  const d={issuer:rfc,day:cmd.to} as MatchView['invoices'][number];
  const fee={day:cmd.from,bankId} as MatchView['fees'][number];
  const x={issuers:[rule]} as MatchView;
  expect(issuerCovers(x,d,fee,packet)).toBe(true);
  expect(issuerCovers(x,d,fee,uid())).toBe(false);
  expect(issuerCovers({...x,issuers:[]},d,fee)).toBe(false);
  expect(issuerCovers({...x,issuers:[rule,rule]},d,fee)).toBe(false);
  expect(issuerCovers(x,{...d,issuer:'OTR010101AAA'},fee)).toBe(false);
  expect(issuerCovers(x,{...d,day:'2026-11-01'},fee)).toBe(false);
  expect(issuerCovers(x,d,{...fee,day:'2026-09-30'})).toBe(false);
  expect(issuerCovers(x,d,{...fee,bankId:uid()})).toBe(false);
});
test('El revisor puede retirar un cotejo con acreditación revocada y conservar el acuse del emisor',()=>{
  const d={id:'xml',uuid:uid(),day:cmd.to,issuer:rfc,name:account.bank,folio:'1',digest,base:'1.00',vat:'0.16',
    items:[{n:1,description:'Comisión',base:'1.00',vat:'0.16'}]};
  const fee={packet:uid(),document,line:uid(),bank:account.bank,bankId,label:account.bank,day:cmd.from,
    digest:support.digest,currency:'MXN',amount:'1.00',vat:'0.16',amountMxn:'1.00',vatMxn:'0.16',valid:true};
  const link={invoice:d,items:[{n:1,fee}],issuerPacket:packet};
  const original=uid();
  const request=uid();
  const h={...event,packet:request,request,release:true,uuid:d.uuid,count:1};
  const x={...base,revision:3,permission:'review',issuers:[],fees:[fee],invoices:[d],excluded:0,watchPending:[],
    links:[{packet:original,detail:link,valid:false}],
    history:[{...h,revision:3},{...h,revision:2,step:'approve',request:uid(),packet:original,release:false},
      {...h,request:original,packet:original,release:false}],
    pending:{packet:request,reason,mine:false,stale:false,detail:{...link,release:original}}};
  expect(readFees(x,base).pending?.detail.issuerPacket).toBe(packet);
  expect(()=>readFees({...x,links:[{packet:original,detail:link,valid:true}]},base)).toThrow();
});
test('El navegador envía identificadores y la decisión, nunca una huella o autorización fabricada',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  let calls=0;
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_fee_issuers');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      calls++;
      if(p_action==='list'){expect(p_data).toEqual({book});return Response.json(base);}
      expect(p_data).toEqual({book,reason,verified:true,request:p_data.request,digest,revision:0,...cmd});
      return Response.json({company:base.company,year:base.year,simulation:true,book,revision:1,
        packet:p_data.request,request:p_data.request,step:p_action});
    },async()=>{
      const x=await loadIssuers(base);
      const choice={...cmd,actor:uid(),support:{digest:'falso'}};
      expect((await sendIssuer(x,'prepare',reason,true,choice)).revision).toBe(1);
      await expect(sendIssuer(x,'prepare',reason,false,choice)).rejects.toThrow();
      await expect(sendIssuer(x,'approve',reason,true)).rejects.toThrow();
      await expect(sendIssuer({...x,permission:'read'},'prepare',reason,true,choice)).rejects.toThrow();
      expect(calls).toBe(2);
    });
  }finally{enabled.mockRestore();}
});

test('Devolver emisor respeta permisos y valida el acuse completo', () =>
  comprobarDevolucion(pending, motivo => sendIssuer(pending, 'reject', motivo, false),
    'Revisa la cuenta bancaria, el soporte y los permisos del ejercicio.'));
