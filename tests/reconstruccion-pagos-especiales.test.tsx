import {expect,test,spyOn} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {readMixed,sendMixed,type MixedState} from '../src/lib/rebuild-mixed-services';
import {previewGroup,validGroupChoice,groupedTotals,specialSchema,type GroupChoice} from '../src/lib/rebuild-mixed-payments';
import {MesaServicios} from '../src/views/reconstruccion/ServiciosMixtos';
import {ResumenPagoEspecial} from '../src/views/reconstruccion/PagosServiciosMixtos';
import {withLocalQueries} from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

const id=()=>crypto.randomUUID(),digest='a'.repeat(64),bankId=id(),doc=id();
const service={invoice:'cfdi',uuid:id(),digest,n:2,day:'2027-01-31',issuerPacket:id(),issuer:'BAN010101AAA',
  bankId,base:'10.00',vat:'1.60',vatRate:'16' as const,other:true as const,description:'Servicio de prueba'};
const bank={line:id(),date:'2027-01-12',account:id(),bankId,label:'Cargo de prueba',opening:true,currency:'USD' as const,amount:'0.58'};
const expense=id();
const x:MixedState={company:'piloto',year:2027,book:id(),revision:0,simulation:true,permission:'prepare',owner:false,blocked:false,digest,
  accounts:[{id:expense,code:'601-01-001',name:'Gastos'}],services:[service,{...service,n:3,base:'5.00',vat:'0.80'}],
  paymentBanks:[bank,{...bank,line:id(),date:'2027-01-20',amount:'0.29'}],banks:[],documents:[{id:doc,month:202701,
    label:'Soporte de ambas partidas',digest:'sha256:'+digest}],history:[],pending:null};
const choice:GroupChoice={invoice:service.invoice,document:doc,special:{services:x.services.map(i=>({n:i.n,expense})),
  banks:x.paymentBanks!.map(b=>({line:b.line,rate:'20'}))}};
test('Convierte a pesos cada cargo y comprueba los tipos de cambio del auxiliar',()=>{
  const group=previewGroup(x,choice)!;
  expect(groupedTotals(group)).toEqual({due:1740n,paid:1740n});
  expect(validGroupChoice(x,choice)).toBeTrue();
  expect(validGroupChoice({...x,documents:[]},choice)).toBeFalse();
  expect(renderToStaticMarkup(<ResumenPagoEspecial group={group}/>)).toContain('0.58 USD × 20 = 11.60 MXN');
  const first=x.paymentBanks![0]!;
  for(const v of [{date:'2027-02-01'},{currency:'MXN' as const},{bankId:id()},{account:id()},{amount:'0.57'}])
    expect(validGroupChoice({...x,paymentBanks:[{...first,...v},x.paymentBanks![1]!]},choice)).toBeFalse();
  for(const rate of ['20.000001','0','1','20.000000000','abc','19.99']){
    const banks=[{line:first.line,rate},choice.special.banks[1]!];
    expect(validGroupChoice(x,{...choice,special:{...choice.special,banks}})).toBeFalse();
  }
  const mxn={...first,opening:false,rate:'20.00000000',mxn:'11.60',accountCurrency:'MXN' as const};
  const one={...choice,special:{banks:[choice.special.banks[0]!],services:[choice.special.services[0]!]}};
  expect(validGroupChoice({...x,paymentBanks:[mxn]},one)).toBeTrue();
  expect(validGroupChoice({...x,paymentBanks:[{...mxn,rate:'19.99999'}]},one)).toBeFalse();
});
test('La suma debe cubrir todos los servicios elegidos, sin repetir conceptos ni renglones',()=>{
  const group=previewGroup(x,choice)!;
  for(const banks of [[],[group.banks[0]],[group.banks[0],group.banks[0]],group.banks.map(p=>({...p,mxn:'0.01'}))])
    expect(specialSchema.safeParse({...group,banks}).success).toBeFalse();
  for(const services of [[],[group.services[0]],[group.services[0],group.services[0]],
    group.services.map(p=>({...p,item:{...p.item,vatRate:'8'}}))])
    expect(specialSchema.safeParse({...group,services}).success).toBeFalse();
  const single={...bank,currency:'MXN' as const,amount:'17.40'};
  const mxn={...x,paymentBanks:[single]};
  expect(validGroupChoice(mxn,{...choice,special:{...choice.special,banks:[{line:bank.line,rate:'1'}]}})).toBeTrue();
  const split={...x,paymentBanks:x.paymentBanks!.map(b=>({...b,currency:'MXN' as const,amount:'5.80'}))};
  expect(validGroupChoice(split,{...choice,special:{services:[{n:2,expense}],banks:choice.special.banks.map(b=>({...b,rate:'1'}))}})).toBeTrue();
});
test('El auxiliar prepara el grupo. Lectura y revisión carecen de esta acción',()=>{
  const html=(y:MixedState)=>renderToStaticMarkup(<MesaServicios x={readMixed(y,y)} send={()=>{throw Error();}}/>);
  expect(html(x)).toContain('groupInvoice');
  for(const y of [{...x,owner:true},{...x,blocked:true},{...x,permission:'read' as const},{...x,permission:'review' as const}])
    expect(html(y)).not.toContain('groupInvoice');
  expect(()=>readMixed({...x,paymentBanks:[bank,bank]},x)).toThrow();
});
test('La propuesta transporta sólo identificadores, tipos y respaldo del grupo',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const reason='Se verificó el tipo de cambio en cada cargo.';
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_mixed_services');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      expect(p_action).toBe('prepare');
      expect(p_data).toEqual({...choice,book:x.book,revision:x.revision,digest,request:p_data.request,reason,verified:true});
      return Response.json({company:x.company,year:x.year,book:x.book,simulation:true,revision:1,
        step:'prepare',packet:p_data.request,request:p_data.request});
    },async()=>{
      await expect(sendMixed(x,'prepare',reason,false,choice)).rejects.toThrow();
      expect((await sendMixed(x,'prepare',reason,true,choice)).revision).toBe(1);
    });
  }finally{enabled.mockRestore();}
});
