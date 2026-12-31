import { comprobarDevolucion } from './acuse-reconstruccion';
import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {amounts,loadVat,readVat,sendVat,vatSteps,type VatState} from '../src/lib/rebuild-fee-vat';
import {withApprovalLock} from '../src/lib/rebuild-approval';
import {MesaDictamen} from '../src/views/reconstruccion/DictamenComisiones';
import {canAssign,readFees} from '../src/lib/rebuild-fee-match';
import {withLocalQueries} from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

const id=()=>crypto.randomUUID(),checkedAt='2027-01-31T16:00:00+00:00',packet=id(),book=id();
const reason='Verifiqué el pago y la proporción documentada.',digest='a'.repeat(64);
const doc={id:'xml',uuid:id(),issuer:'BAN010101AAA',name:'Banco de prueba',day:'2027-01-31',
  base:'5.00',vat:'0.80',items:[{}]};
const state:VatState={company:'lab',year:2027,book,revision:0,digest,simulation:true,permission:'prepare',owner:false,
  options:[{doc,complete:true,fresh:true,intact:true,checkedAt}],decisions:[],history:[],blocked:false,pending:null};
const detail={doc,credit:'0.35',expense:'0.45',treatment:'partial' as const,links:[id()],checkedAt};
const event={actor:id(),step:'prepare' as const,reason,packet,request:packet,reverse:false,at:checkedAt,
  uuid:doc.uuid,credit:detail.credit,expense:detail.expense};
const review:VatState={...state,permission:'review',revision:1,history:[event],
  pending:{packet,detail,reason,mine:false,stale:false}};
const html=(x:VatState)=>renderToStaticMarkup(<MesaDictamen x={x} send={()=>{throw Error();}}/>);

test('Importe en centavos, crédito parcial documentado y cero sin asiento',()=>{
  expect(amounts('credit','0.80')).toEqual({credit:80n,expense:0n});
  expect(amounts('expense','0.80')).toEqual({credit:0n,expense:80n});
  expect(amounts('zero','0.00')).toEqual({credit:0n,expense:0n});
  expect(amounts('partial','0.80','0.35')).toEqual({credit:35n,expense:45n});
  for(const n of ['0.00','-0.01','0.80','1.00','0.005','0.1','1e-2']) expect(amounts('partial','0.80',n)).toBeUndefined();
  expect(amounts('credit','0.80','0.35')).toBeUndefined();
  expect(amounts('zero','0.80')).toBeUndefined();
});
test('Los permisos de dictamen exigen otra persona y bloquean autorizaciones desactualizadas',()=>{
  expect(readVat(review,state)).toEqual(review);
  expect(vatSteps(review)).toEqual(['approve','reject']);
  expect(vatSteps({...review,pending:{...review.pending!,mine:true}})).toEqual([]);
  expect(vatSteps({...review,pending:{...review.pending!,stale:true}})).toEqual(['reject']);
  expect(vatSteps({...state,owner:true})).toEqual([]);
  expect(html(review)).toContain('Aprobar dictamen');
  expect(html({...review,permission:'read'})).not.toContain('Aprobar dictamen');
  expect(html({...state,options:[{...state.options[0]!,fresh:false}]})).not.toContain('Dictaminar este CFDI');
  for(const change of [{book:id()},{company:'otra'},{year:2026},{simulation:false},{pending:null},
    {pending:{...review.pending!,detail:{...detail,credit:'0.36'}}}])
    expect(()=>readVat({...review,...change},state)).toThrow();
});
test('El XML mixto permite exclusivamente conceptos de comisión y conserva el IVA pendiente',()=>{
  const i={n:1,base:'5.00',vat:'0.80',description:'Comisión bancaria'};
  const invoice={...doc,digest,folio:'10',base:'10.00',vat:'1.60',items:[i,{...i,n:2,other:true,description:'Otro servicio'}]};
  const fee={packet,day:doc.day,bankId:id(),bank:'Banco de prueba',line:id(),label:'Enero',currency:'MXN',
    amount:i.base,amountMxn:i.base,vat:i.vat,vatMxn:i.vat,document:id(),digest:'sha256:'+digest,valid:true};
  const match=readFees({...state,fees:[fee],invoices:[invoice],links:[],watchPending:[],excluded:0},state);
  expect(canAssign(match,match.invoices[0]!,[{packet,n:1}])).toBeTrue();
  expect(canAssign(match,match.invoices[0]!,[{packet,n:2}])).toBeFalse();
  const option={...state.options[0]!,doc:invoice,complete:false};
  expect(html(readVat({...state,options:[option]},state))).toContain('CFDI mixto');
  expect(()=>readVat({...state,options:[{...option,complete:true}]},state)).toThrow();
});
test('Solo reintenta una aprobación que PostgreSQL confirmó abortada y conserva la solicitud idéntica',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const bodies:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_fee_vat');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      if(p_action==='list')return Response.json(review);
      expect(p_action).toBe('approve');
      expect(p_data).toEqual({book,request:p_data.request,packet,revision:1,digest,verified:true,reason});
      bodies.push(String(init?.body));
      if(bodies.length===1)return Response.json({message:'ocupado',code:'55P03'},{status:500});
      return Response.json({company:'lab',year:2027,simulation:true,revision:2,book,step:'approve',packet,request:p_data.request});
    },async()=>{
      const x=await loadVat(state);
      expect((await sendVat(x,'approve',reason,true)).revision).toBe(2);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toBe(bodies[1]);
      await expect(sendVat(x,'approve',reason,false)).rejects.toThrow();
    });
  }finally{enabled.mockRestore();}
  let n=0;
  for(const [a,c] of [['prepare','55P03'],['approve','42501'],['approve','40001']] as const)
    await withApprovalLock(a,async()=>{n++;return {error:{code:c}};});
  await expect(withApprovalLock('approve',async()=>{n++;throw Error('Sin respuesta');})).rejects.toThrow();
  expect(n).toBe(4);
});

test('Devolver dictamen de IVA respeta permisos y valida el acuse completo', () =>
  comprobarDevolucion(review, motivo => sendVat(review, 'reject', motivo, false),
    'Verifica la autorización, la vigencia del XML y el saldo de IVA.',
    'El diario está ocupado. Actualiza los dictámenes y revisa el último acuse antes de reintentar.'));
