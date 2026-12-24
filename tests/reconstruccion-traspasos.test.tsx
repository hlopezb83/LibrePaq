import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {approvedSupports,verifyChoice,verifyPayment,type PaymentBank} from '../src/lib/rebuild-next-payment';
import {transitAccounts,transferGroups,createTransfer,transferTarget,transferAmount} from '../src/lib/rebuild-bank-transfer';
import {nextSteps,readNext,type NextDiary,type NextDetail} from '../src/lib/rebuild-next';
import {DetalleTraspaso,TraspasoApertura} from '../src/views/reconstruccion/TraspasoApertura';

const id=()=>crypto.randomUUID(),digest='b'.repeat(64),doc=id(),request=id(),at='2027-04-10T12:00:00Z';
const src:PaymentBank={line:id(),statement:id(),version:2,account:id(),previous:id(),date:'2027-04-07',amount:'-20.00',
  bankId:id(),support:'sha256:'+digest,hash:digest,currency:'MXN',label:'MXN 1001'};
const dst:PaymentBank={...src,line:id(),statement:id(),account:id(),previous:id(),bankId:id(),support:'sha256:'+'c'.repeat(64),
  amount:'1.00',currency:'USD',label:'USD 1002'};
const x:NextDiary={company:'laboratorio',year:2027,book:id(),permission:'prepare',generation:1,revision:0,closed:false,owner:false,
  closedReview:false,closeBlocked:true,enabled:true,simulation:true,nextBook:null,pending:null,digest,history:[],alerts:[],
  bankLines:[src,dst],portfolio:[],receipts:[],documents:[{id:doc,month:202704,label:'Soporte de traspaso',kind:'support',digest:'sha256:'+'a'.repeat(64)}],
  accounts:[src,dst].map((b,i)=>({code:'102-01-00'+(i+1),id:b.account,currency:b.currency,name:b.label,
    opening:'200',balance:'200',selectable:false}))};
const choice=createTransfer(src,dst,'20');
const plan:NextDetail={date:src.date,period:4,lines:[
  {account:src.account,currency:'MXN',nominal:'20.00',rate:'1',credit:'20.00',debit:'0.00'},
  {account:dst.account,currency:'USD',nominal:'1.00',rate:'20',credit:'0.00',debit:'20.00'}],
  payment:{kind:'transfer',bank:src,targetBank:dst,currency:'MXN',amount:'20.00',rate:'1',paidMxn:'20.00',
    incoming:false,fx:'0.00',items:[]}};
test('Se exige un abono en otra cuenta del mismo mes con origen, moneda y monto íntegros',()=>{
  expect(transferAmount(src,dst,'20')).toBe(2000n);
  const pesos={...dst,amount:'20.00',currency:'MXN' as const};
  expect(transferAmount(src,pesos,'1')).toBe(2000n);
  expect(transferAmount({...src,currency:'USD'},{...dst,amount:'20.00'},'19.17139215')).toBe(38343n);
  for(const delta of [{bankId:src.bankId},{account:src.account},{statement:src.statement},{previous:src.previous},
    {support:src.support},{line:src.line},{date:'2027-05-01'},{date:'2027-04-06'},{amount:'-20.00'},{amount:'20.01'}]){
    expect(transferTarget(src,{...pesos,...delta})).toBeFalse();
  }
  for(const rate of ['','0','20.01','20.000000000','2e1'])expect(transferAmount(src,dst,rate)).toBeNull();
  expect(transferAmount({...src,currency:'USD'},pesos,'1')).toBeNull();
});
test('Las dos versiones y el plan aprobado deben coincidir con las líneas de banco',()=>{
  expect(verifyChoice(x,choice)).toEqual(choice);
  verifyPayment(x,plan,choice);
  for(const change of [{version:1},{line:src.line},{statement:id()},{version:4},{amount:'999'},{rate:'20.01'}])
    expect(()=>verifyChoice(x,{...choice,transfer:{...choice.transfer,...change}})).toThrow();
  for(const change of [{targetBank:{...dst,hash:'c'.repeat(64)}},{targetBank:undefined},{incoming:true},{fx:'1'},{paidMxn:'21'}])
    expect(()=>verifyPayment(x,{...plan,payment:{...plan.payment!,...change}},choice)).toThrow();
  expect(()=>verifyPayment(x,{...plan,lines:[...plan.lines].reverse()},choice)).toThrow();
  expect(()=>verifyPayment(x,{...plan,lines:[plan.lines[0]!,{...plan.lines[1]!,rate:'19'}]},choice)).toThrow();
  expect(renderToStaticMarkup(<DetalleTraspaso d={plan}/>)).toContain(dst.statement);
  expect(renderToStaticMarkup(<TraspasoApertura opening={x} onReady={()=>{throw Error();}}/>)).toContain('transferSource');
});
test('El revisor es distinto del auxiliar y el soporte queda reservado al aprobar',()=>{
  const pending={step:'prepare' as const,kind:'entry' as const,document:doc,detail:plan,reason:'Soporte correcto del traspaso',packet:request,mine:false};
  const first={...pending,actor:id(),request,revision:1,at};
  const reviewing:NextDiary={...x,permission:'review',pending,revision:1,history:[first]};
  expect(nextSteps(readNext(reviewing,reviewing))).toEqual(['approve','reject']);
  expect(nextSteps({...reviewing,pending:{...pending,mine:true}})).toEqual([]);
  expect(nextSteps({...reviewing,permission:'read'})).toEqual([]);
  const approved:NextDiary={...reviewing,bankLines:[],revision:2,pending:null,
    history:[{...first,actor:id(),request:id(),revision:2,step:'approve',detail:null},first]};
  expect(approvedSupports(readNext(approved,approved),true).has(doc)).toBeTrue();
});

const sell:PaymentBank={...dst,amount:'-20.00'};
const buy:PaymentBank={...src,amount:'383.43'};
const sale:NextDiary={...x,bankLines:[sell,buy]};
const fx='19.17139215';
const saleChoice=createTransfer(sell,buy,fx);
const salePlan:NextDetail={date:sell.date,period:4,lines:[
  {account:sell.account,currency:'USD',nominal:'20.00',rate:fx,credit:buy.amount,debit:'0.00'},
  {account:buy.account,currency:'MXN',nominal:buy.amount,rate:'1',credit:'0.00',debit:buy.amount}],
  payment:{kind:'transfer',bank:sell,targetBank:buy,currency:'USD',amount:'20.00',rate:fx,paidMxn:buy.amount,
    incoming:false,fx:'0.00',items:[]}};
test('La venta usa el TC de salida y convierte una sola vez los USD a pesos',()=>{
  expect(transferTarget(sell,buy)).toBeTrue();
  expect(transferAmount(sell,buy,fx)).toBe(38343n);
  expect(transferAmount(sell,{...buy,amount:'400.01'},'20.00025')).toBe(40001n);
  expect(transferAmount(sell,{...buy,amount:'400.00'},'20.00025')).toBeNull();
  expect(verifyChoice(sale,saleChoice)).toEqual(saleChoice);
  verifyPayment(sale,salePlan,saleChoice);
  const markup=renderToStaticMarkup(<DetalleTraspaso d={salePlan}/>);
  expect(markup).toContain('Venta de dólares');
  expect(markup).toContain(fx+' MXN por USD');
  expect(markup).toContain('383.43 MXN');
  expect(markup).toContain(sell.statement);
  expect(markup).toContain(buy.statement);
  expect(renderToStaticMarkup(<DetalleTraspaso d={plan}/>)).toContain('Compra de dólares');
  const pending={step:'prepare' as const,kind:'entry' as const,document:doc,detail:salePlan,reason:'Comprobé la venta de dólares',packet:request,mine:false};
  const first={...pending,actor:id(),request,revision:1,at};
  const reviewing:NextDiary={...sale,permission:'review',pending,revision:1,history:[first]};
  expect(nextSteps(readNext(reviewing,reviewing))).toEqual(['approve','reject']);
});
test('Se rechazan centavos, cambio de fecha, duplicados y paridad invertida al vender dólares',()=>{
  for(const amount of ['383.42','383.44','383.430','-383.43','0.00'])expect(transferAmount(sell,{...buy,amount},fx)).toBeNull();
  for(const rate of ['','0.05216105','1','1.0000','19.171392151','1.917e1'])expect(transferAmount(sell,buy,rate)).toBeNull();
  for(const change of [{date:'2027-04-06'},{date:'2027-05-01'},{date:'2028-04-07'},{support:sell.support},
    {statement:sell.statement},{line:sell.line},{currency:'USD' as const}])expect(transferTarget(sell,{...buy,...change})).toBeFalse();
  for(const bankLines of [[sell,sell,buy],[sell,buy,buy],[sell],[buy],[{...sell,version:3},buy],[sell,{...buy,version:3}]]){
    expect(()=>verifyChoice({...sale,bankLines},saleChoice)).toThrow();
  }
  for(const change of [{currency:'USD' as const},{code:'201-02-001'},{selectable:true}]) {
    const stale={...sale,accounts:sale.accounts.map(a=>a.id===buy.account?{...a,...change}:a)};
    expect(()=>verifyChoice(stale,saleChoice)).toThrow();
    expect(()=>verifyPayment(stale,salePlan)).toThrow();
  }
  for(const change of [{rate:'1'},{rate:'19.1714'},{currency:'MXN' as const},{nominal:'19.99'}]){
    expect(()=>verifyPayment(sale,{...salePlan,lines:[{...salePlan.lines[0]!,...change},salePlan.lines[1]!]},saleChoice)).toThrow();
  }
  for(const change of [{rate:fx},{currency:'USD' as const},{nominal:'383.44'}]){
    expect(()=>verifyPayment(sale,{...salePlan,lines:[salePlan.lines[0]!,{...salePlan.lines[1]!,...change}]},saleChoice)).toThrow();
  }
  expect(()=>verifyPayment(sale,salePlan,createTransfer(sell,buy,'19.1714'))).toThrow();
});

const clearing={id:id(),code:'121-01-074',name:'Fondos en tránsito',currency:'MXN' as const,selectable:true,
  transitEligible:true,balance:'0.00',opening:'0.00',group:'121'};
const may={...buy,date:'2027-05-02'};
const transit:NextDiary={...sale,accounts:[...sale.accounts,clearing],bankLines:[sell,may]};
const via={account:clearing.id,code:clearing.code,name:clearing.name};
const transitChoice=createTransfer(sell,may,fx,clearing.id);
const transitPlan:NextDetail={...salePlan,payment:{...salePlan.payment!,targetBank:may,transit:via}};
test('Dos pólizas del mismo ejercicio liquidan el auxiliar en pesos y conservan la salida en USD',()=>{
  expect(transferTarget(sell,may)).toBeFalse();
  expect(transferTarget(sell,may,true)).toBeTrue();
  expect(verifyChoice(transit,transitChoice)).toEqual(transitChoice);
  verifyPayment(transit,transitPlan,transitChoice);
  const groups=transferGroups(transitPlan)!;
  expect(groups).toHaveLength(2);
  expect(groups[0]!.title).toContain(sell.date);
  expect(groups[1]!.title).toContain(may.date);
  expect(groups[0]!.lines[0]!.currency).toBe('USD');
  expect(groups[0]!.lines[1]).toEqual({account:clearing.id,currency:'MXN',rate:'1',nominal:'383.43',debit:'383.43',credit:'0.00'});
  expect(groups[1]!.lines[1]).toEqual({account:clearing.id,currency:'MXN',rate:'1',nominal:'383.43',credit:'383.43',debit:'0.00'});
  expect(transferGroups(salePlan)).toBeNull();
  const markup=renderToStaticMarkup(<DetalleTraspaso d={transitPlan}/>);
  expect(markup).toContain(clearing.code);
  expect(markup).toContain('Las dos pólizas se autorizan juntas.');
  const pending={step:'prepare' as const,kind:'entry' as const,document:doc,detail:transitPlan,reason:'Revisión del tránsito',packet:request,mine:false};
  const first={...pending,actor:id(),request,revision:1,at};
  const reviewing:NextDiary={...transit,permission:'review',pending,revision:1,history:[first]};
  expect(nextSteps(readNext(reviewing,reviewing))).toEqual(['approve','reject']);
  expect(nextSteps({...reviewing,alerts:['Periodo bloqueado']})).toEqual(['reject']);
});
test('La cuenta debe pertenecer al libro, ser apta y tener confirmación explícita',()=>{
  expect(transitAccounts(transit)).toEqual([clearing]);
  for(const delta of [{transitEligible:false},{balance:'0.01'},{opening:'0.01'},{selectable:false},{currency:'USD' as const}]){
    const stale:NextDiary={...transit,accounts:[...sale.accounts,{...clearing,...delta}]};
    expect(transitAccounts(stale)).toEqual([]);
    expect(()=>verifyChoice(stale,transitChoice)).toThrow();
  }
  for(const delta of [{confirmTransit:false},{confirmTransit:undefined},{transit:undefined},{transit:id()},{transit:src.account}]){
    expect(()=>verifyChoice(transit,{...transitChoice,transfer:{...transitChoice.transfer,...delta}})).toThrow();
  }
  for(const delta of [undefined,{...via,code:'102-01-001'},{...via,name:'Otro auxiliar'},{...via,account:id()}]){
    expect(()=>verifyPayment(transit,{...transitPlan,payment:{...transitPlan.payment!,transit:delta}},transitChoice)).toThrow();
  }
  expect(()=>verifyChoice({...transit,bankLines:[sell,buy]},transitChoice)).toThrow();
  expect(()=>verifyChoice({...transit,bankLines:[sell,{...may,date:'2028-01-01'}]},transitChoice)).toThrow();
  expect(()=>verifyChoice({...transit,bankLines:[sell,{...may,date:'2027-03-31'}]},transitChoice)).toThrow();
});
