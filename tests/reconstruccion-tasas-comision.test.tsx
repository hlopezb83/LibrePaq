import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {checkFeeSplit,exactCharge,sameFee,validFeeRate,verifyFee,type FeeDetail} from '../src/lib/rebuild-payment-fee';
import {readVat,sendVat,splitCredit,type VatState} from '../src/lib/rebuild-fee-vat';
import {TasaComision} from '../src/views/reconstruccion/ComisionTransferencia';
import {MesaDictamen} from '../src/views/reconstruccion/DictamenComisiones';
import {withLocalQueries} from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

const id=()=>crypto.randomUUID(),checkedAt='2027-01-31T16:00:00+00:00';
const fee={document:id(),amount:'5.00',vat:'0.40',vatRate:'8' as const};
const doc={id:'xml',uuid:id(),issuer:'BAN010101AAA',name:'Banco de prueba',day:'2027-01-31',
  base:'1.50',vat:'0.20',items:[{},{other:true as const}]};
const rates={vat8:'0.04',vat16:'0.16'};
const option={doc,...rates,mixedComplete:true,complete:true,fresh:true,intact:true,checkedAt};
const state:VatState={company:'lab',year:2027,book:id(),revision:0,digest:'a'.repeat(64),simulation:true,permission:'prepare',
  owner:false,options:[option],decisions:[],history:[],blocked:false,pending:null};

test('La tasa del soporte participa en el cálculo, la selección y la identidad del pago',()=>{
  const bank={currency:'USD' as const,rate:'19.20',amount:'5.40'};
  const detail:FeeDetail={...fee,currency:'USD',digest:'sha256:'+'a'.repeat(64),amountMxn:'96.00',vatMxn:'7.68',
    principal:'0.00',principalMxn:'0.00',expense:id(),vatAccount:id(),status:'pending'};
  const accounts=[{id:detail.expense,currency:'MXN',code:'601-01-005'},{id:detail.vatAccount!,currency:'MXN',code:'119-01-008'}];
  const lines=[{account:id(),credit:'103.68',debit:'0.00'},{account:detail.expense,credit:'0.00',debit:'96.00'},
    {account:detail.vatAccount!,credit:'0.00',debit:'7.68'}];
  expect(verifyFee(bank,detail,lines,accounts,true)).toBeTrue();
  expect(verifyFee(bank,detail,lines,[accounts[0]!,{...accounts[1]!,code:'119-01-001'}],true)).toBeFalse();
  expect(checkFeeSplit({...bank,amount:'25.40'},fee)).toBeTrue();
  expect(exactCharge(bank,fee)).toBeTrue();
  expect(exactCharge(bank,{...fee,vatRate:undefined})).toBeFalse();
  expect(sameFee(detail,{...fee,vatRate:undefined})).toBeFalse();
  for(const vat of ['0','0.39','0.41','0.80']) expect(validFeeRate({...fee,vat})).toBeFalse();
  expect(validFeeRate({...fee,amount:'0.07',vat:'0.01'})).toBeTrue();
  const html=renderToStaticMarkup(<TasaComision fee={fee} update={()=>{throw Error();}}/>);
  expect(html).toContain('feeVatRate');
  expect(html).toContain('119-01-008');
});
test('Se limita cada IVA al monto de su tasa y se rechaza una distribución incompleta',()=>{
  expect(splitCredit(option,20n)).toEqual({credit8:4n,credit16:16n});
  expect(splitCredit(option,0n)).toEqual({credit8:0n,credit16:0n});
  expect(splitCredit(option,10n,'0.02')).toEqual({credit8:2n,credit16:8n});
  expect(splitCredit({...option,vat8:'0.20',vat16:'0.00'},10n)).toEqual({credit8:10n,credit16:0n});
  for(const hint of [undefined,'','0.0','0.005','0.05','-0.01','1e-2']) expect(splitCredit(option,10n,hint)).toBeUndefined();
  expect(splitCredit(option,19n,'0.02')).toBeUndefined();
  expect(splitCredit(option,20n,'0.04')).toBeUndefined();
});
test('Se habilita el dictamen mixto sólo con servicios cubiertos y tasas conciliadas',()=>{
  const x=readVat(state,state);
  const html=renderToStaticMarkup(<MesaDictamen x={x} send={()=>{throw Error();}}/>);
  expect(html).toContain('los servicios del CFDI mixto');
  expect(html).toContain('Dictaminar este CFDI');
  for(const change of [{vat8:'0.03'},{vat16:undefined},{mixedComplete:false},{mixedComplete:undefined}]){
    expect(()=>readVat({...state,options:[{...option,...change}]},state)).toThrow();
  }
  const detail={doc,...rates,credit:'0.10',expense:'0.10',credit8:'0.02',credit16:'0.08',checkedAt,links:[id()],treatment:'partial' as const};
  const decision={valid:true,packet:id(),detail};
  expect(readVat({...state,decisions:[decision]},state).decisions[0]?.detail).toEqual(detail);
  expect(()=>readVat({...state,decisions:[{...decision,detail:{...detail,credit8:'0.03'}}]},state)).toThrow();
});
test('El RPC recibe el crédito del 8 % sólo en la distribución que lo exige',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const reason='Conforme al expediente de prueba.';
  const choice={invoice:doc.id,treatment:'partial' as const,credit:'0.10'};
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_fee_vat');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      expect(p_action).toBe('prepare');
      expect(p_data).toMatchObject({...choice,credit8:'0.02'});
      return Response.json({company:state.company,year:state.year,book:state.book,simulation:true,revision:1,
        step:'prepare',packet:p_data.request,request:p_data.request});
    },async()=>{
      await expect(sendVat(state,'prepare',reason,true,choice)).rejects.toThrow();
      expect((await sendVat(state,'prepare',reason,true,{...choice,credit8:'0.02'})).revision).toBe(1);
    });
  }finally{enabled.mockRestore();}
});
