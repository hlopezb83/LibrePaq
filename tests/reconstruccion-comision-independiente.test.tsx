import { consultarDocumento } from './piloto-consulta';
import {availableFeeOutflows, standalonePlan} from '../src/lib/rebuild-documents';
import {refundSources} from '../src/lib/rebuild-refunds';
import { expect,test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {checkDiaryRevision,ChangedDiary} from '../src/lib/rebuild-approval';
import { readNext,type NextDiary,type NextDetail } from '../src/lib/rebuild-next';
import { verifyChoice,verifyPayment } from '../src/lib/rebuild-next-payment';
import { exactCharge,checkFeeSplit } from '../src/lib/rebuild-payment-fee';
import { verifyEntry,type PostingList } from '../src/lib/rebuild-posting';
import { DetallePoliza } from '../src/views/reconstruccion/ComprobanteDiario';
import { DiarioApertura } from '../src/views/reconstruccion/AperturaEjercicio';

const id=()=>crypto.randomUUID(),expense=id(),vatAccount=id(),bank=id(),digest='c'.repeat(64),sha='sha256:'+digest;
const ref={line:id(),statement:id(),version:2},date='2027-01-12';
const split={document:id(),amount:'5.00',vat:'0.80'},selection={...ref,standalone:true,fee:split,rate:'1'} as const;
const fee={...split,principal:'0.00',principalMxn:'0.00',amountMxn:'5.00',vatMxn:'0.80',expense,vatAccount,
  digest:'sha256:'+'a'.repeat(64),status:'pending' as const,currency:'MXN' as const};
const source={...ref,date,bankId:id(),previous:id(),hash:digest,support:sha,amount:'-5.80',account:bank,
  currency:'MXN' as const,label:'Banco 0101 · Comisión'};
const accounts=[{id:bank,name:'Banco',code:'102-01-001',selectable:false},
  {id:expense,name:'Comisiones',code:'601-01-005',selectable:true},
  {id:vatAccount,name:'IVA pendiente',code:'119-01-001',selectable:true}]
  .map(a=>({...a,opening:'0',balance:'0',currency:'MXN' as const}));
const lines=[{account:bank,debit:'0',credit:'5.80'},
  {account:expense,debit:'5.00',credit:'0'},{account:vatAccount,debit:'0.80',credit:'0'}];
const payment={kind:'standalone' as const,bank:source,fee,paidMxn:'5.80',amount:'5.80',fx:'0',
  rate:'1',currency:'MXN' as const,incoming:false,items:[]};
const detail:NextDetail={payment,date,period:1,lines:lines.map(l=>({...l,currency:'MXN',rate:'1',nominal:l.debit==='0'?l.credit:l.debit}))};
const docs:NextDiary['documents']=[{id:id(),digest:sha,label:'Respaldo bancario',month:202701,kind:'support'},
  {id:split.document,digest:fee.digest,label:'Desglose de enero',month:202701,kind:'support'}];
const book:NextDiary={company:'prueba',book:id(),year:2027,generation:1,revision:0,history:[],owner:false,simulation:true,
  permission:'prepare',enabled:true,nextBook:null,closed:false,closeBlocked:true,pending:null,digest,bankLines:[source],
  alerts:[],documents:docs,portfolio:[],receipts:[],accounts};

test('El cargo independiente consume todo el egreso, incluso en dólares y cuando declara IVA cero',()=>{
  const cash={amount:'5.80',rate:'1',currency:'MXN' as const};
  expect(exactCharge(cash,split)).toBe(true);
  expect(checkFeeSplit(cash,split)).toBe(false);
  expect(exactCharge({...cash,amount:'5'},{...split,vat:'0'})).toBe(true);
  for(const amount of ['5.81','5.79','-5.80','0','']) expect(exactCharge({...cash,amount},split)).toBe(false);
  expect(exactCharge({...cash,currency:'USD',rate:'19.2'},split)).toBe(true);
  expect(exactCharge({...cash,rate:'19.2'},split)).toBe(false);
  expect(exactCharge({currency:'USD',rate:'17.5',amount:'0.02'},{...split,amount:'0.01',vat:'0.01'})).toBe(false);
});
test('Apertura admite egreso sin cartera, exige el mismo renglón y rechaza desvíos de la póliza',()=>{
  const x=readNext(book,book);
  const cmd=verifyChoice(x,selection);
  verifyPayment(x,detail,cmd);
  for(const bad of [{...selection,rep:'r'},{...selection,allocations:[]},{...selection,version:1},
    {...selection,statement:id()},{...selection,fee:{...split,vat:'0.81'}},{...selection,fee:{...split,document:id()}}])
    expect(()=>verifyChoice(x,bad)).toThrow();
  expect(()=>verifyChoice({...x,bankLines:[{...source,amount:'5.80'}]},selection)).toThrow();
  expect(()=>verifyChoice({...x,documents:[]},selection)).toThrow();
  expect(()=>verifyPayment(x,{...detail,payment:{...payment,fx:'1'}},cmd)).toThrow();
  expect(()=>verifyPayment(x,{...detail,payment:{...payment,kind:'foreign'}},cmd)).toThrow();
  expect(()=>verifyPayment(x,{...detail,payment:{...payment,fee:{...fee,principal:'0.01'}}},cmd)).toThrow();
  expect(()=>verifyPayment(x,{...detail,lines:detail.lines.slice(0,2)},cmd)).toThrow();
  expect(renderToStaticMarkup(<DiarioApertura x={x} send={()=>{}}/>)).toContain('Comisión bancaria independiente');
  const pending={packet:id(),kind:'entry' as const,step:'prepare' as const,reason:'Comisión simulada',
    document:docs[0]!.id,mine:false,detail};
  const y:NextDiary={...x,permission:'review',pending,revision:1,history:[{...pending,actor:id(),at:date+'T12:00:00Z',
    request:pending.packet,revision:1}]};
  const html=renderToStaticMarkup(<DiarioApertura x={readNext(y,y)} send={()=>{}}/>);
  expect(html).toContain('Autorizar operación');
  expect(html).toContain('Desglose de enero');
  expect(html).not.toContain('Importe para el proveedor');
});
test('Una versión que cambió requiere actualizar antes de reintentar, sin exponer el error del servidor',()=>{
  const changed={code:'40001',message:'detalle de prueba reservado'};
  expect(()=>checkDiaryRevision(changed)).toThrow(ChangedDiary);
  try { checkDiaryRevision(changed); } catch(e) {
    expect(String(e)).toContain('Actualiza el diario');
    expect(String(e)).not.toContain(changed.message);
  }
  expect(checkDiaryRevision(null)).toBeUndefined();
  expect(checkDiaryRevision({code:'42501'})).toBeUndefined();
});
test('Dos egresos del mismo estado cubren una sola comisión e IVA sin perder el origen',()=>{
  const bank={...source,amount:'-5.00'},vatBank={...bank,line:id(),amount:'-0.80',label:'IVA de comisión'};
  const x=readNext({...book,bankLines:[bank,vatBank]},book);
  const pick={...selection,vatLine:vatBank.line},cmd=verifyChoice(x,pick);
  const plan={...detail,payment:{...payment,bank,vatBank}};
  verifyPayment(x,plan,cmd);
  expect(()=>verifyChoice(x,selection)).toThrow();
  expect(()=>verifyChoice(x,{...pick,vatLine:bank.line})).toThrow();
  expect(()=>verifyPayment(x,detail,cmd)).toThrow();
  for(const v of [{amount:'-0.79'},{amount:'0.80'},{date:'2027-01-13'},{currency:'USD' as const},
    {account:id()},{previous:id()},{version:3},{statement:id()},{bankId:id()},{support:'sha256:'+'d'.repeat(64)}]){
    const tax={...vatBank,...v};
    expect(()=>verifyChoice({...x,bankLines:[bank,tax]},pick)).toThrow();
    expect(()=>verifyPayment(x,{...plan,payment:{...plan.payment,vatBank:tax}},cmd)).toThrow();
  }
  expect(()=>verifyChoice(x,{...pick,fee:{...split,vatRate:'8'}})).toThrow();
  const pending={packet:id(),kind:'entry' as const,step:'prepare' as const,reason:'Comisión con IVA separado',
    document:docs[0]!.id,mine:false,detail:plan};
  const review:NextDiary={...x,permission:'review',pending,revision:1,history:[{...pending,actor:id(),
    at:date+'T12:00:00Z',request:pending.packet,revision:1}]};
  const html=renderToStaticMarkup(<DiarioApertura x={readNext(review,review)} send={()=>{}}/>);
  expect(html).toContain('Movimiento del IVA');
  expect(html).toContain(vatBank.line);
  expect(html).toContain(bank.label);
  const later={...vatBank,date:'2027-01-15'},two={...x,bankLines:[bank,later]};
  const twoPlan={...plan,payment:{...plan.payment,vatBank:later,splitDates:true as const}};
  const separate=verifyChoice(two,{...pick,confirmVatDate:true});
  verifyPayment(two,twoPlan,separate);
  expect(()=>verifyChoice(two,pick)).toThrow();
  expect(()=>verifyChoice(x,{...pick,confirmVatDate:true})).toThrow();
  expect(()=>verifyChoice({...two,bankLines:[bank,{...later,date:'2027-02-01'}]},separate)).toThrow();
  expect(()=>verifyPayment(two,twoPlan,cmd)).toThrow();
  const display={...review,bankLines:two.bankLines,pending:{...pending,detail:twoPlan},
    history:review.history.map(h=>({...h,detail:twoPlan}))};
  const splitHtml=renderToStaticMarkup(<DiarioApertura x={readNext(display,display)} send={()=>{}}/>);
  expect(splitHtml).toContain('Póliza de comisión · 2027-01-12');
  expect(splitHtml).toContain('Póliza de IVA · 2027-01-15');
});
test('La reconstrucción utiliza la transitoria y jamás vuelve a acreditar el banco',async()=>{
  const x:PostingList={simulation:true,company:'prueba',run:id(),book:id(),year:2026,kind:'B',generation:1,revision:0,
    alerts:[],owner:false,closed:false,permission:'prepare',digest,nextBook:null,recoverable:false,pending:null,history:[],
    accounts:accounts.map(a=>({...a,bank:false,...(a.id===bank?{name:'Pagos por identificar',code:'107-01-001',selectable:true}:{})}))};
  const a={...ref,kind:'standalone' as const,support:sha,clearing:'auxiliar',bankRate:'1',bankCurrency:'MXN' as const,
    bankAmount:'5.80',fee,paidMxn:'5.80'};
  const row={settlement:a,lines,period:10,date:'2026-10-31',rate:'1',currency:'MXN' as const};
  expect(verifyEntry(x,row)).toBe(true);
  expect(verifyEntry({...x,accounts:x.accounts.map(v=>({...v,bank:v.id===bank}))},row)).toBe(false);
  expect(verifyEntry(x,{...row,settlement:{...a,bankRate:'2'}})).toBe(false);
  const tax={...ref,line:id(),journal:'folio14',clearing:'auxiliar14',support:sha,account:bank,currency:'MXN' as const,
    date:row.date,nominal:'0.80',mxn:'0.80',rate:'1'};
  expect(verifyEntry(x,{...row,settlement:{...a,vatBank:tax}})).toBe(true);
  for(const m of [{line:a.line},{statement:id()},{clearing:a.clearing},{mxn:'0.79'},{nominal:'0.79'},{account:id()}]){
    expect(verifyEntry(x,{...row,settlement:{...a,vatBank:{...tax,...m}}})).toBe(false);
  }
  const next={...row,date:'2026-10-31',settlement:{...a,bankDate:'2026-10-20',vatBank:tax}};
  expect(verifyEntry(x,next)).toBe(true);
  const b={...ref,clearing:a.clearing,support:sha,currency:a.bankCurrency,date:row.date,rate:'1',nominal:'5.80',mxn:'5.80',label:'Comisión'};
  const choice={standalone:true as const,...ref,clearing:b.clearing,fee:split};
  await consultarDocumento(q=>q.choice?{plan:row}:{options:[b]}, async()=>{
    expect(await availableFeeOutflows(x)).toEqual([b]);
    expect(await standalonePlan(x,b,choice)).toEqual(row);
    await expect(standalonePlan(x,{...b,version:3},choice)).rejects.toThrow();
  });
  const conEtiqueta={...next,settlement:{...next.settlement,vatBank:{...tax,label:'IVA'}}};
  await consultarDocumento(q=>q.choice?{plan:conEtiqueta}:{options:[b,b]},async()=>{
    await expect(availableFeeOutflows(x)).rejects.toThrow();
    const principal={...b,date:'2026-10-20',mxn:'5.00',nominal:'5.00'};
    const iva={...b,line:tax.line,nominal:tax.nominal,mxn:tax.mxn,clearing:tax.clearing,label:'IVA'};
    await expect(standalonePlan(x,principal,choice,iva)).rejects.toThrow();
    const combination={...choice,vatLine:tax.line,confirmVatDate:true as const};
    expect(await standalonePlan(x,principal,combination,iva)).toEqual(conEtiqueta);
    await expect(standalonePlan(x,principal,combination,{...iva,label:'Diferente'})).rejects.toThrow();
  });
  expect(verifyEntry(x,{...next,date:'2026-10-20'})).toBe(false);
  expect(verifyEntry(x,{...next,settlement:{...next.settlement,bankDate:'2026-09-20'}})).toBe(false);
  const html=renderToStaticMarkup(<DetallePoliza x={x} d={row}/>);
  expect(html).toContain('El saldo bancario se conserva');
  expect(html).not.toContain('Importe para el proveedor');
});

test('Un abono parcial de IVA no consume base de comisión ni autoriza duplicados',()=>{
  const credit={...source,line:id(),amount:'0.40',label:'Abono de IVA parcial'};
  const packet=id(),doc=id(),target=id();
  const history=(d:NextDetail,k:string,r:number,document:string):NextDiary['history']=>{
    const base={packet:k,kind:'entry' as const,reason:'Soporte simulado comprobado',document,at:date+'T18:00:00Z'};
    return [{...base,revision:r,request:id(),actor:id(),detail:null,step:'approve'},
      {...base,revision:r-1,request:k,actor:id(),detail:d,step:'prepare'}];
  };
  const view:NextDiary={...book,revision:2,history:history(detail,packet,2,docs[0]!.id),bankLines:[credit]};
  const choice={line:credit.line,statement:credit.statement,version:credit.version,rate:'1',refund:{packet,amount:'0.00',vat:'0.40'}};
  const refund={...choice.refund,expense,vatAccount,amountMxn:'0.00',vatMxn:'0.40',status:'pending' as const};
  const plan:NextDetail={date,period:1,lines:[{...detail.lines[0]!,nominal:'0.40',debit:'0.40',credit:'0'},
    {...detail.lines[2]!,nominal:'0.40',debit:'0',credit:'0.40'}],
    payment:{bank:credit,kind:'refund',paidMxn:'0.40',currency:'MXN',amount:'0.40',fx:'0',rate:'1',incoming:true,items:[],refund}};
  const x=readNext(view,view);
  expect(verifyChoice(x,choice)).toEqual(choice);
  verifyPayment(x,plan,choice);
  for(const patch of [{packet:id()},{amount:'0.01'},{vat:'0.41'}])
    expect(()=>verifyChoice(x,{...choice,refund:{...choice.refund,...patch}})).toThrow();
  for(const patch of [{bankId:id()},{previous:id()},{date:'2027-01-01'},{amount:'-0.40'}])
    expect(()=>verifyChoice({...x,bankLines:[{...credit,...patch}]},choice)).toThrow();
  const y=readNext({...x,history:[...history(plan,target,4,doc),...x.history],revision:4,bankLines:[]},x);
  const state=refundSources(y);
  expect(state.fees[0]?.amountLeft).toBe(500n);
  expect(state.fees[0]?.vatLeft).toBe(40n);
  expect(state.undo[0]?.packet).toBe(target);
  expect(()=>verifyChoice(y,choice)).toThrow();
  expect(renderToStaticMarkup(<DiarioApertura x={y} send={()=>{}}/>)).toContain('Reembolso de comisión bancaria');
  expect(()=>readNext({...y,history:[...history(plan,target,2,doc)],revision:2},y)).toThrow();
});
