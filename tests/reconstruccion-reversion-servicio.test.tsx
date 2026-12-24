import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {loadMixed,readMixed,sendMixed,
  type MixedState,type Service} from '../src/lib/rebuild-mixed-services';
import {MesaServicios} from '../src/views/reconstruccion/ServiciosMixtos';
import {withLocalQueries} from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

const id=()=>crypto.randomUUID(),book=id(),packet=id(),bankId=id(),digest='7'.repeat(64);
const item:Service={uuid:id(),n:2,invoice:'xml',bankId,issuerPacket:id(),issuer:'BAN010101AAA',description:'Servicio de internet',
  base:'12.07',vat:'1.93',vatRate:'16',day:'2026-10-31',other:true,digest};
const bank={line:id(),label:'Egreso de octubre',bankId,amount:'14.00',date:'2026-10-16',opening:false};
const account={id:id(),name:'Internet',code:'601-01-004'};
const document={id:id(),label:'Soporte de octubre',month:202610,digest:'sha256:'+digest};
const detail={item,account,bank,document};
const reason='Verifiqué la factura y el servicio recibido.';
const base:MixedState={company:'lab',book,year:2026,revision:0,simulation:true,permission:'prepare',owner:false,blocked:false,
  digest,history:[],pending:null,accounts:[account],banks:[bank],services:[item],documents:[document]};
const review:MixedState={...base,revision:1,permission:'review',pending:{packet,reason,mine:false,stale:false,detail},
  history:[{packet,step:'prepare',actor:id(),request:packet,reason,at:'2026-11-01T09:00:00Z',detail}]};
const html=(x:MixedState)=>renderToStaticMarkup(<MesaServicios x={x} send={()=>{throw Error();}}/>);


const active={packet,detail,available:true,vatLocked:false};
const posted:MixedState={...base,revision:2,banks:[],documents:[],services:[],active:[active],
  history:[{...review.history[0]!,step:'approve',request:id()},...review.history]};
const choice={reverse:packet};

test('La reversión parte de una autorización, conserva la referencia y requiere dictamen resuelto',()=>{
  expect(readMixed(posted,base)).toEqual(posted);
  expect(html(posted)).toContain('Revertir servicio');
  expect(html({...posted,permission:'read'})).not.toContain('Revertir servicio');
  expect(html({...posted,active:[{...active,vatLocked:true}]})).toContain('revierte el dictamen');
  expect(html({...posted,active:[{...active,available:false}]})).not.toContain('Revertir servicio');
  expect(html({...review,pending:{...review.pending!,detail:{...detail,reverse:packet}}})).toContain('Aprobar reversión del servicio');
  for(const patch of [{history:[]},{active:[active,active]},{active:[{...active,packet:id()}]},
    {active:[{...active,detail:{...detail,reverse:packet}}]},
    {history:[{...posted.history[0]!,packet:id(),detail:{...detail,reverse:packet}},...posted.history]}]){
    expect(()=>readMixed({...posted,...patch},base)).toThrow();
  }
});
test('Al revertir se envía únicamente el acuse de origen y la verificación de la persona',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  try{
    let calls=0;
    await withLocalQueries((url,init)=>{
      calls++;
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_mixed_services');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      if(p_action==='list') return Response.json(posted);
      expect(p_action).toBe('prepare');
      expect(p_data).toEqual({book,request:p_data.request,reverse:packet,revision:2,digest,reason,verified:true});
      return Response.json({company:'lab',year:2026,simulation:true,revision:3,book,step:'prepare',
        request:p_data.request,packet:p_data.request});
    },async()=>{
      const view=await loadMixed(base);
      for(const patch of [{available:false},{vatLocked:true},{packet:id()}]){
        await expect(sendMixed({...view,active:[{...active,...patch}]},'prepare',reason,true,choice)).rejects.toThrow();
      }
      await expect(sendMixed(view,'prepare',reason,false,choice)).rejects.toThrow();
      expect((await sendMixed(view,'prepare',reason,true,choice)).revision).toBe(3);
      expect(calls).toBe(2);
    });
  }finally{enabled.mockRestore();}
});
