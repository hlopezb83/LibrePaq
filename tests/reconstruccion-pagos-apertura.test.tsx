import {expect,spyOn,test} from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as pilot from '../src/lib/rebuild-year';
import { loadNext,nextSteps,previewNext,readNext,sendNext,type NextDetail,type NextDiary } from '../src/lib/rebuild-next';
import { movementPage, SelectorMovimiento } from '../src/views/reconstruccion/SelectorMovimiento';
import { approvedSupports,verifyChoice,verifyPayment,type PaymentBank } from '../src/lib/rebuild-next-payment';
import { checkFeeSplit,feeNet } from '../src/lib/rebuild-payment-fee';
import { DiarioApertura } from '../src/views/reconstruccion/AperturaEjercicio';
import { AplicacionCartera,filterBank } from '../src/views/reconstruccion/AplicacionCartera';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID(),bank=uuid(),supplier=uuid(),loss=uuid(),sourceBook=uuid(),actor=uuid(),request=uuid();
const date='2027-01-05',scope={company:'piloto',year:2027,permission:'prepare' as const},reason='Revisé el desglose de ambas facturas';
const digest='a'.repeat(64),sha='sha256:'+digest;
const line:PaymentBank={date,amount:'-60.00',version:2,line:uuid(),statement:uuid(),bankId:uuid(),previous:uuid(),
  label:'Banco 1122 · Flete MXN',account:bank,currency:'MXN',hash:digest,support:sha};
const support=uuid();
const book:NextDiary={...scope,book:uuid(),generation:1,simulation:true,revision:0,owner:false,closed:false,enabled:true,
  nextBook:null,closeBlocked:true,pending:null,alerts:[],history:[],digest,bankLines:[line],receipts:[],
  accounts:[
    {code:'102-01-001',name:'Bancos',currency:'MXN',id:bank,balance:'91',opening:'91',selectable:false},
    {code:'201-02-001',name:'Proveedor',currency:'USD',id:supplier,balance:'57',opening:'57',selectable:false},
    {code:'701-01-001',name:'Pérdida',currency:'MXN',id:loss,balance:'0',opening:'0',selectable:true}
  ],
  documents:[{id:support,month:202701,label:'Desglose',kind:'support',digest:sha}],
  portfolio:[1,2].map(n=>({invoice:'EXT-'+n,id:'id-'+n,account:supplier,foreign:true,direction:'RECIBIDO',name:'Transportes',
    folio:'FX-'+n,sourceYear:2026,sourceVersion:'C',sourceBook,sourcePacket:uuid(),sourceSupport:uuid(),sourceHash:digest,
    currency:'USD',rate:'18.5',closingRate:'19',balance:String(n),opening:String(n),original:String(n),partial:0,
    bookBalance:String(n*19),openingMxn:String(n*19),lastDate:'2026-10-10'}))
};
const choice={line:line.line,statement:line.statement,version:2,rate:'1',allocations:[1,2].map(n=>({
  invoice:'EXT-'+n,amount:String(n),paid:String(n*20)
}))};
const payment:NonNullable<NextDetail['payment']>={kind:'foreign',bank:line,rate:'1',amount:'60',currency:'MXN',incoming:false,
  paidMxn:'60',fx:'-3',items:choice.allocations.map((a,n)=>({...a,before:a.amount,after:'0',partial:1,account:supplier,
    historicalRate:'18.5',bookRate:'19',paidMxn:a.paid,fx:String(-n-1),currency:'USD',bookAmount:String((n+1)*19),decision:'Procedente'}))};
const plan:NextDetail={date,period:1,payment,lines:[
  {account:bank,nominal:'60',rate:'1',debit:'0',credit:'60',currency:'MXN'},
  {account:supplier,nominal:'3',rate:'19',debit:'57',credit:'0',currency:'USD'},
  {account:loss,nominal:'3',rate:'1',debit:'3',credit:'0',currency:'MXN'}
]};
const pending={packet:request,step:'prepare' as const,kind:'entry' as const,document:support,detail:plan,reason,mine:false};
function review(detail:NextDetail):NextDiary {
  return {...book,permission:'review',pending:{...pending,detail},revision:1,
    history:[{...pending,detail,request,actor,revision:1,at:date+'T12:00:00Z'}]};
}
test('Cartera de C en el libro nuevo, soporte del mes, desglose y aprobación independiente',()=>{
  const x=review(plan);
  expect(nextSteps(readNext(x,x))).toEqual(['approve','reject']);
  const html=renderToStaticMarkup(<DiarioApertura x={x} send={()=>{throw Error('Consulta');}}/>);
  for(const text of ['FX-1','FX-2','Libro C','Pérdida','TC al cierre 19','Diferencia cambiaria de 2027','-3.00 MXN','Autorizar operación'])
    expect(html).toContain(text);
  expect(html).not.toContain('Enviar aplicación a revisión');
  expect(html).toContain('El pago asigna toda la salida al proveedor');
  expect(nextSteps({...x,permission:'read'})).toEqual([]);
  expect(nextSteps({...x,pending:{...pending,mine:true}})).toEqual([]);
  const hidden=review({...plan,payment:undefined,restricted:true});
  expect(nextSteps(readNext(hidden,hidden))).toEqual(['reject']);
  expect(renderToStaticMarkup(<DiarioApertura x={hidden} send={()=>{}}/>)).not.toContain(line.label);
});
test('El auxiliar puede investigar referencias previas aun cuando no hay líneas disponibles',()=>{
  for(const bankLines of [book.bankLines,[]]){
    const html=renderToStaticMarkup(<AplicacionCartera x={{...book,bankLines}} onChange={()=>{}}>{null}</AplicacionCartera>);
    expect(html).toContain('¿Por qué falta un movimiento?');
    expect(html).toContain('puede excluir toda la cuenta');
    expect(html.includes('No hay movimientos disponibles')).toBe(!bankLines.length);
  }
});
test('Se distinguen los 65.80 de banco, los 60 del proveedor y los 3 de pérdida en dos invoices',()=>{
  const bankLine={...line,amount:'-65.80'},expense=uuid(),vatAccount=uuid();
  const proof={id:uuid(),month:202701,label:'Comprobante COM-27',kind:'support' as const,digest:'sha256:'+'c'.repeat(64)};
  const selection={amount:'5.00',vat:'0.80',document:proof.id};
  const fee={...selection,expense,vatAccount,digest:proof.digest,principal:'60.00',principalMxn:'60.00',
    amountMxn:'5.00',vatMxn:'0.80',currency:'MXN' as const,status:'pending' as const};
  const gross={...payment,bank:bankLine,amount:'65.80',paidMxn:'65.80',fee};
  const entry:NextDetail={...plan,payment:gross,lines:[
    {...plan.lines[0]!,nominal:'65.80',credit:'65.80'},...plan.lines.slice(1),
    {account:expense,nominal:'5',rate:'1',debit:'5',credit:'0',currency:'MXN'},
    {account:vatAccount,nominal:'0.80',rate:'1',debit:'0.80',credit:'0',currency:'MXN'}
  ]};
  const x:NextDiary={...review(entry),bankLines:[bankLine],documents:[...book.documents,proof],
    accounts:[...book.accounts,
      {id:expense,code:'601-01-005',name:'Comisiones',currency:'MXN',opening:'0',balance:'0',selectable:true},
      {id:vatAccount,code:'119-01-001',name:'IVA pendiente',currency:'MXN',opening:'0',balance:'0',selectable:true}]};
  const selected=verifyChoice(x,{...choice,fee:selection});
  verifyPayment(x,entry,selected);
  expect(nextSteps(readNext(x,x))).toEqual(['approve','reject']);
  const html=renderToStaticMarkup(<DiarioApertura x={x} send={()=>{throw Error('Consulta');}}/>);
  for(const s of ['Salida bancaria con comisión · 65.80 MXN','Importe para el proveedor · 60.00 MXN',
    'Comisión bancaria · 5.00 MXN','IVA pendiente de revisión · 0.80 MXN','-3.00 MXN','Comprobante COM-27'])
    expect(html).toContain(s);
  expect(html).not.toContain('El pago asigna toda la salida al proveedor');
  expect(()=>verifyChoice(x,choice)).toThrow();
  for(const delta of [{month:202702},{id:uuid()},{digest:line.support}])
    expect(()=>verifyChoice({...x,documents:[{...proof,...delta}]},selected)).toThrow();
  for(const delta of [{vatMxn:'0.81'},{expense:loss},{vatAccount:null},{principal:'65.80'},{digest:sha},{status:'accepted'}])
    expect(()=>verifyPayment(x,{...entry,payment:{...gross,fee:Object.assign({},fee,delta)}},selected)).toThrow();
  const sameProof=review({...entry,payment:{...gross,fee:{...fee,document:support,digest:sha}}});
  expect(()=>readNext({...x,pending:sameProof.pending,history:sameProof.history},x)).toThrow();
  const approved:NextDiary={...x,pending:null,revision:2,history:[
    {...pending,step:'approve',request:uuid(),detail:null,actor:uuid(),revision:2,at:date+'T12:05:00Z'},...x.history]};
  expect(approvedSupports(approved,true)).toEqual(new Set([proof.id]));
  expect(()=>verifyChoice(approved,selected)).toThrow();
});
test('El IVA cero debe ser explícito y el reparto debe cuadrar también en pesos',()=>{
  const usd={currency:'USD' as const,rate:'19.50',amount:'65.80'};
  const f={amount:'5.00',vat:'0.80',document:uuid()};
  expect(checkFeeSplit(usd,f)).toBe(true);
  expect(checkFeeSplit(usd,{...f,vat:'0'})).toBe(true);
  expect(feeNet(usd.amount,f)).toBe(6000n);
  for(const bad of [{amount:'0'},{amount:'65.00'},{vat:'5.01'},{vat:''},{vat:'-0.80'},{vat:'0.801'},
    {document:''},{status:'pending'}]) expect(checkFeeSplit(usd,{...f,...bad})).toBe(false);
  expect(checkFeeSplit({...usd,amount:'0.02'},{...f,amount:'0.01',vat:'0'})).toBe(false);
});
test('La aplicación rechaza diferencias incluso con partidas balanceadas',()=>{
  for(const bad of [{version:3},{statement:uuid()},{line:uuid()},{rate:'20'},{account:bank},
    {allocations:[choice.allocations[0],choice.allocations[0]]},
    {allocations:[choice.allocations[0],{...choice.allocations[1],paid:'39.99'}]},
    {allocations:[{...choice.allocations[0],amount:'1.01'},choice.allocations[1]]}])
    expect(()=>verifyChoice(book,{...choice,...bad})).toThrow();
  for(const bad of [{bank:{...line,version:4}},{fx:'-2.99'},{amount:'59.99'},{items:payment.items.slice(1)},
    {items:payment.items.map(i=>({...i,partial:2}))},{items:payment.items.map(i=>({...i,after:'0.01'}))}])
    expect(()=>verifyPayment(book,{...plan,payment:{...payment,...bad}},choice)).toThrow();
  for(const bad of [{sourceBook:book.book},{sourceYear:2025},{openingMxn:'21'},{bookBalance:'19.01'},{account:loss}])
    expect(()=>readNext({...book,portfolio:book.portfolio.map(i=>({...i,...bad}))},scope)).toThrow();
});
test('El servidor recibe la elección y vuelve a calcular, nunca recibe partidas, importes contables ni ajustes sugeridos',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const head={...scope,simulation:true,book:book.book,generation:1,revision:0,nextBook:null,digest};
  const cmd={request,reason,step:'prepare' as const,kind:'entry' as const,document:support,choice,plan};
  let calls=0;
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_next');
      const {p_action,p_data}=JSON.parse(String(init?.body));
      calls++;
      if(p_action==='list')return Response.json(book);
      expect(p_data.choice).toEqual(choice);
      expect(p_data.lines).toBeUndefined();
      expect(p_data.plan).toBeUndefined();
      if(p_action==='preview')return Response.json({...head,plan});
      expect(p_action).toBe('prepare');
      return Response.json({...head,request,revision:1,step:'prepare',kind:'entry',packet:request});
    },async()=>{
      const x=await loadNext(scope);
      const proposed=await previewNext(x,choice);
      expect(proposed).toEqual(plan);
      expect((await sendNext(scope,x,{...cmd,plan:proposed})).revision).toBe(1);
      await expect(sendNext(scope,{...x,documents:x.documents.map(d=>({...d,month:202702}))},cmd)).rejects.toThrow();
      await expect(previewNext({...x,permission:'review'},choice)).rejects.toThrow();
      expect(calls).toBe(3);
    });
  } finally {enabled.mockRestore();}
});
test('Encontrar una transferencia por referencia, importe y UUID distingue movimientos de la misma fecha',()=>{
  const lines=Array.from({length:5000},()=>({...line,line:uuid(),amount:'-1234.50'}));
  const last=lines[4999]!;
  expect(filterBank(lines,'1122 2027-01-05 1,234.50 fLeTe')).toHaveLength(5000);
  expect(filterBank(lines,'1122 '+last.line)).toEqual([last]);
  expect(filterBank(lines,'MXN 2026-01-05')).toHaveLength(0);
});

test('Paginación de 1,005 líneas idénticas por importe y fecha, sin perder ni duplicar movimientos',()=>{
  const rows=Array.from({length:1005},()=>({...line,line:uuid()}));
  const visible=filterBank(rows,'1122 flete 60.00');
  const pages=Array.from({length:11},(_,i)=>movementPage(visible,i));
  expect(pages.flatMap(page=>page.rows.map(r=>r.line))).toEqual(rows.map(r=>r.line));
  expect(pages[10]!.rows.length).toBe(5);
  expect(movementPage([],10).current).toBe(0);
  expect(movementPage(rows,20).current).toBe(10);
  expect(movementPage(rows,-2).current).toBe(0);
  expect(filterBank(rows,rows.at(-1)!.line)).toEqual([rows.at(-1)!]);
  const html=renderToStaticMarkup(<SelectorMovimiento name="testSource" lines={rows} value=""
    onChange={()=>{}} label="Salidas" placeholder="Selecciona una salida"/>);
  expect(html).toContain('testSourceNext');
  expect(html).toContain('1005 movimientos coinciden');
  expect(html.match(/<option/g)).toHaveLength(101);
  expect(html).toContain(rows[99]!.line);
  expect(html).not.toContain(rows[100]!.line);
});

test('Una parcialidad de 0.33 USD deja 0.67 USD y 13.07 MXN sin alterar la tasa ni la salida',()=>{
  const b={...line,amount:'-6.60'};
  const parts={...choice,allocations:[{invoice:'EXT-1',amount:'0.33',paid:'6.60'}]};
  const detail:NextDetail={date,period:1,payment:{...payment,bank:b,amount:'6.60',paidMxn:'6.60',fx:'-0.17',
    items:[{...payment.items[0]!,...parts.allocations[0]!,bookAmount:'6.43',before:'1',after:'0.67',bookRate:'19.50',
      paidMxn:'6.60',fx:'-0.17'}]},lines:[
    {...plan.lines[0]!,nominal:'6.60',credit:'6.60'},
    {...plan.lines[1]!,nominal:'0.33',rate:'19.50',debit:'6.44'},
    {account:supplier,nominal:'0.01',rate:'1',debit:'0',credit:'0.01',currency:'MXN',bookRounding:true},
    {...plan.lines[2]!,nominal:'0.17',debit:'0.17'}
  ]};
  const diary=(d:NextDetail):NextDiary=>({...review(d),bankLines:[b],portfolio:[
    {...book.portfolio[0]!,closingRate:'19.50',openingMxn:'19.50',bookBalance:'19.50'}]});
  const x=diary(detail);
  verifyPayment(x,detail,verifyChoice(x,parts));
  expect(nextSteps(readNext(x,x))).toEqual(['approve','reject']);
  const html=renderToStaticMarkup(<DiarioApertura x={x} send={()=>{}}/>);
  expect(html).toContain('Redondeo del saldo en MXN');
  expect(html).toContain('0.67 USD');
  const lines=detail.lines;
  for(const change of [
    {bookRounding:undefined},{account:bank},{currency:'USD' as const,rate:'19.50'},
    {credit:'0.02',nominal:'0.02'},{debit:'0.01',credit:'0'}
  ]) {
    const altered=diary({...detail,lines:lines.map((l,n)=>n===2?{...l,...change}:l)});
    expect(()=>readNext(altered,altered)).toThrow();
  }
  // Conservar el cuadre global tampoco legitima cargar otro centavo al proveedor.
  const extra=diary({...detail,lines:lines.map((l,n)=>n===2?{...l,credit:'0.02',nominal:'0.02'}:
    n===3?{...l,debit:'0.18',nominal:'0.18'}:l)});
  expect(()=>readNext(extra,extra)).toThrow();
  const redacted=diary({...detail,payment:undefined,restricted:true});
  expect(nextSteps(readNext(redacted,redacted))).toEqual(['reject']);
});
