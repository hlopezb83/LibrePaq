import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {bankProjection,validBankFx,type BankFx} from '../src/lib/rebuild-bank-valuation';
import {readNext,nextSteps,type NextDiary} from '../src/lib/rebuild-next';
import {DetalleValuacion,ValuacionBancos,NominalApertura} from '../src/views/reconstruccion/ValuacionBancos';
import {readExerciseReport} from '../src/lib/supabase/supabase-reports-version';

const id=()=>crypto.randomUUID(),first=id(),second=id(),gain=id(),loss=id(),doc=id(),packet=id(),digest='b'.repeat(64);
const rows=[
  {account:first,code:'102-01-002',nominal:'18.00',bookMxn:'339'},
  {account:second,code:'102-01-004',nominal:'47.00',bookMxn:'921'}
];
const x:NextDiary={company:'laboratorio',year:2027,book:id(),permission:'prepare',generation:1,revision:0,closed:false,owner:false,
  closeBlocked:false,enabled:true,simulation:true,nextBook:null,pending:null,digest,history:[],alerts:[],fxBalances:rows,
  bankLines:[],portfolio:[],receipts:[],documents:[{id:doc,month:202712,label:'Tasa diciembre',kind:'support',digest:'sha256:'+digest}],
  accounts:[...rows,{account:gain,code:'702-01-001',bookMxn:'0'},{account:loss,code:'701-01-001',bookMxn:'0'}].map((b,i)=>
    ({code:b.code,id:b.account,currency:i<2?'USD':'MXN',name:'Prueba',selectable:false,opening:b.bookMxn,balance:b.bookMxn}))};
const fx:BankFx={rate:'19.50',items:[{...rows[0]!,delta:'12',finalMxn:'351'},{...rows[1]!,delta:'-4.50',finalMxn:'916.50'}],
  lines:[{account:first,debit:'12',credit:'0'},{account:second,debit:'0',credit:'4.50'},
    {account:gain,debit:'0',credit:'12'},{account:loss,debit:'4.50',credit:'0'}]};

test('tasa de cierre, redondeo por banco y saldos negativos en centavos enteros',()=>{
  expect(readNext(x,x).fxBalances).toEqual(rows);
  const preview=bankProjection(rows,'19.50');
  expect(preview?.gain).toBe(1200n);
  expect(preview?.loss).toBe(450n);
  expect(bankProjection([{...rows[0]!,nominal:'-0.01'}],'19.5')?.items[0]?.final).toBe(-20n);
  expect(bankProjection([{...rows[0]!,nominal:'0'}],'19.5')?.items[0]?.change).toBe(-33900n);
  for(const bad of ['0','1','1.00','-1','019','19,4','','999999.01','19.123456789','1e2'])
    expect(bankProjection(rows,bad)).toBeNull();
  for(const bad of [[rows[1],rows[1]],[{...rows[0],bookMxn:'337'}],[{...rows[0],account:gain}]])
    expect(()=>readNext({...x,fxBalances:bad},x)).toThrow();
});

test('valida el ajuste completo por cuenta, sin netear las diferencias de signo contrario',()=>{
  expect(validBankFx(fx,x.accounts)).toBe(true);
  for(const mutation of [
    {...fx,rate:'20'},{...fx,lines:fx.lines.slice(1)},{...fx,lines:[...fx.lines.slice(0,3),fx.lines[0]!]},
    {...fx,items:[{...fx.items[0]!,delta:'10'},fx.items[1]!]},
    {...fx,lines:fx.lines.map(l=>l.account===first?{...l,debit:'13',credit:'1'}:l)}
  ]) expect(validBankFx(mutation,x.accounts)).toBe(false);
  const openingFx=fx.items.map(i=>({account:i.account,code:i.code,nominal:i.nominal,bookMxn:i.finalMxn,rate:fx.rate}));
  const y={...x,year:2028,documents:[],openingFx,fxBalances:[],accounts:x.accounts.map((a,i)=>
    ({...a,opening:openingFx[i]?.bookMxn??'0',balance:openingFx[i]?.bookMxn??'0'}))};
  const html=renderToStaticMarkup(<NominalApertura x={readNext(y,y)}/>);
  expect(html).toContain('Apertura de bancos en dólares');
  expect(html).toContain('19.50');
  expect(()=>readNext({...y,openingFx:[{...openingFx[0],rate:'20'}]},y)).toThrow();
});

test('presenta los saldos, la confirmación y la póliza separada antes del cierre',()=>{
  const html=renderToStaticMarkup(<ValuacionBancos x={x} rate="19.50" checked={false} onRate={()=>{}} onCheck={()=>{}}/>);
  expect(html).toContain('nextBankFxChecked');
  expect(html).toContain('102-01-002');
  expect(html).toContain('Pérdida cambiaria');
  const detail=renderToStaticMarkup(<DetalleValuacion x={x} fx={fx}/>);
  expect(detail).toContain('Póliza de valuación bancaria');
  expect(detail).toContain('702-01-001');
  expect(detail).toContain('701-01-001');
  const d={date:'2027-12-31',period:13,lines:[],gain:'0',restricted:true};
  const reason='Cierre con cuentas restringidas';
  const event={revision:1,packet,kind:'close',document:doc,reason,detail:d,step:'prepare',actor:id(),request:packet,at:'2027-12-31T22:00:00Z'};
  const review={...x,permission:'review' as const,revision:1,fxBalances:[],history:[event],pending:{...event,mine:false}};
  expect(nextSteps(readNext(review,review))).toEqual(['reject']);
  expect(()=>readNext({...review,history:[{...event,detail:{...d,bankFx:fx}}]},review)).toThrow();
});

test('reporte de periodo 13 admite valuación contable sin simular un depósito en USD',()=>{
  const accounts=x.accounts.map((a,i)=>({id:a.id,code:a.code,currency:a.currency,name:a.name,company_id:x.company,
    parent_code:null,type:i<2?'ACTIVO':i===2?'INGRESOS':'GASTOS',nature:i===2?'ACREEDORA':'DEUDORA',
    level:3,sat_group_code:i<2?'102.01':i===2?'702.01':'701.01',initial_balance:a.opening,is_affectable:true}));
  const movements=fx.lines.map((l,i)=>({account_id:l.account,poliza_id:'next:'+packet+':fx',source:'next:'+packet+':fx:'+i,
    cargo:l.debit,abono:l.credit,polizas:{company_id:x.company,ejercicio:x.year,periodo:13,origin:'VALUACION_BANCARIA'}}));
  const r=readExerciseReport({...x,active:true,accounts,movements},x.company,x.year);
  expect(r.simulation.book).toBe(x.book);
});
