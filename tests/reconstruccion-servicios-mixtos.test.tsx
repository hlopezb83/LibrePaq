import { comprobarDevolucion } from './acuse-reconstruccion';
import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {loadMixed,matchingCharge,matchingProof,mixedSteps,readMixed,sendMixed,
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
const choice={invoice:'xml',n:2,expense:account.id,document:document.id,line:bank.line};
const html=(x:MixedState)=>renderToStaticMarkup(<MesaServicios x={x} send={()=>{throw Error();}}/>);

test('El servicio comprueba cuenta, cargo al centavo, soporte del mes y tasa por concepto',()=>{
  expect(readMixed(base,base)).toEqual(base);
  expect(matchingCharge(item,bank)).toBeTrue();
  for(const patch of [{amount:'13.99'},{amount:'14.01'},{bankId:id()},{date:'2026-11-01'}]){
    expect(matchingCharge(item,{...bank,...patch})).toBeFalse();
  }
  expect(matchingProof(item,{...document,month:202609})).toBeFalse();
  for(const change of [{book:id()},{company:'otra'},{year:2027},{simulation:false},{banks:[bank,bank]},
    {services:[item,item]},{services:[{...item,vatRate:'8'}]},{services:[{...item,other:false}]}]){
    expect(()=>readMixed({...base,...change},base)).toThrow();
  }
  expect(readMixed({...base,services:[{...item,vatRate:'8',vat:'0.97'}]},base).services[0]?.vat).toBe('0.97');
});
test('La propuesta no reserva el cargo. Solo el otro revisor puede autorizar una propuesta vigente',()=>{
  expect(mixedSteps(base)).toEqual(['prepare']);
  expect(mixedSteps({...base,owner:true})).toEqual([]);
  expect(mixedSteps({...base,permission:'read'})).toEqual([]);
  expect(mixedSteps(readMixed(review,base))).toEqual(['approve','reject']);
  expect(mixedSteps({...review,blocked:true})).toEqual(['reject']);
  expect(mixedSteps({...review,pending:{...review.pending!,mine:true}})).toEqual([]);
  expect(mixedSteps({...review,pending:{...review.pending!,stale:true}})).toEqual(['reject']);
  expect(html(base)).toContain('Servicio de internet');
  expect(html(review)).toContain('Aprobar servicio');
  expect(html(review)).toContain('Reclasificación del pago por identificar');
  expect(html(review)).toContain(document.digest);
  expect(html({...review,permission:'read'})).not.toContain('Aprobar servicio');
  expect(html({...review,blocked:true})).toContain('Devolver servicio');
});
test('Envía identidades verificadas al servidor, sin importes ni datos contables editables',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  try{
    let calls=0;
    await withLocalQueries((url,init)=>{
      calls++;
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_mixed_services');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      if(p_action==='list') return Response.json(base);
      expect(p_action).toBe('prepare');
      expect(p_data).toEqual({book,request:p_data.request,...choice,revision:0,digest,reason,verified:true});
      return Response.json({company:'lab',year:2026,simulation:true,revision:1,book,step:'prepare',
        request:p_data.request,packet:p_data.request});
    },async()=>{
      const view=await loadMixed(base);
      for(const patch of [{n:1},{document:id()},{line:id()},{expense:id()},{invoice:'otro'}]){
        await expect(sendMixed(view,'prepare',reason,true,{...choice,...patch})).rejects.toThrow();
      }
      await expect(sendMixed(view,'prepare',reason,false,choice)).rejects.toThrow();
      await expect(sendMixed(view,'approve',reason,true,choice)).rejects.toThrow();
      expect((await sendMixed(view,'prepare',reason,true,choice)).revision).toBe(1);
      expect(calls).toBe(2);
    });
  }finally{enabled.mockRestore();}
});

test('Devolver servicio respeta permisos y valida el acuse completo', () =>
  comprobarDevolucion(review, motivo => sendMixed(review, 'reject', motivo, false),
    'Revisa el concepto pendiente, la cuenta del gasto, el soporte y el cargo exacto del mes.',
    'El diario está ocupado. Actualiza los servicios y revisa el último acuse antes de reintentar.'));
