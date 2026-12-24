import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {verifyChoice,verifyPayment,type PaymentBank} from '../src/lib/rebuild-next-payment';
import {readNext,type NextDiary,type NextDetail} from '../src/lib/rebuild-next';
import {hasYearTransfer,TraspasoAnual,DetalleTraspasoAnual} from '../src/views/reconstruccion/TraspasoAnual';

const id=()=>crypto.randomUUID(),digest='a'.repeat(64),packet=id(),ref='TR-ANUAL-80';
function fixture(arrives:boolean){
  const year=arrives?2028:2027,period=arrives?1:12,date=arrives?'2028-01-02':'2027-12-31';
  const via=id(),sourceId=id(),origin=id();
  const destination={account:id(),previous:id(),bankId:id(),bank:'BASE',last4:'2244'};
  const found={packet,reference:ref,amount:'10.25',transit:via,sourceDate:'2027-12-31',sourceBankId:sourceId,
    bankId:destination.bankId,destination:destination.account,previous:destination.previous};
  const bank:PaymentBank={line:id(),statement:id(),version:2,account:arrives?destination.account:origin,
    previous:arrives?destination.previous:id(),date,amount:arrives?'10.25':'-10.25',
    bankId:arrives?destination.bankId:sourceId,support:'sha256:'+digest,hash:digest,currency:'MXN',label:ref};
  const carry=arrives?'10.25':'0';
  const common={currency:'MXN' as const,opening:'100',balance:'100',selectable:false};
  const x:NextDiary={company:'laboratorio',year,book:id(),permission:'prepare',generation:1,revision:0,closed:false,
    owner:false,closedReview:false,closeBlocked:true,enabled:true,simulation:true,nextBook:null,pending:null,
    digest,history:[],alerts:[],bankLines:[bank],portfolio:[],receipts:[],documents:[],
    yearTransfers:{destinations:[destination],pending:arrives?[found]:[]},
    accounts:[{...common,code:'102-01-001',id:origin,name:'Banco emisor'},
      {...common,code:'102-01-003',id:destination.account,name:'Banco receptor'},
      {...common,id:via,code:'121-01-080',name:'Fondos en tránsito',balance:carry,opening:carry,selectable:true,transitEligible:!arrives}]};
  const c={statement:bank.statement,line:bank.line,version:2,yearTransfer:arrives?
    {direction:'in',packet,confirmed:true}:{direction:'out',destination:destination.account,transit:via,reference:ref,confirmed:true}};
  const line={currency:'MXN' as const,nominal:'10.25',rate:'1'};
  const plan:NextDetail={date,period,lines:[
    {...line,account:bank.account,credit:arrives?'0.00':'10.25',debit:arrives?'10.25':'0.00'},
    {...line,account:via,credit:arrives?'10.25':'0.00',debit:arrives?'0.00':'10.25'}
  ],payment:{kind:'transfer',bank,currency:'MXN',amount:'10.25',rate:'1',paidMxn:'10.25',incoming:arrives,fx:'0.00',items:[],
    yearTransfer:arrives?{...found,direction:'in'}:{direction:'out',transit:via,reference:ref,
      destination:destination.account,bankId:destination.bankId,previous:destination.previous}}};
  return {x,bank,c,plan};
}

for(const arrives of [false,true])test('Traspaso MXN con comprobante de '+(arrives?'enero':'diciembre'),()=>{
  const {x,bank,c,plan}=fixture(arrives);
  const view=readNext(x,x),choice=verifyChoice(view,c);
  verifyPayment(view,plan,choice);
  expect(hasYearTransfer(view)).toBeTrue();
  expect(renderToStaticMarkup(<TraspasoAnual opening={view} onReady={()=>{throw Error();}}/>))
    .toContain(arrives?'yearPacket':'yearBankLine');
  const detail=renderToStaticMarkup(<DetalleTraspasoAnual d={plan} x={view}/>);
  expect(detail).toContain(ref);
  expect(detail).toContain('BASE •••• 2244');
  expect(detail).toContain('121-01-080');
  for(const delta of [{confirmed:false},{direction:'bad'},{packet:id()},{destination:bank.account},{transit:bank.account},{reference:'!' }]){
    expect(()=>verifyChoice(view,{...c,yearTransfer:{...c.yearTransfer,...delta}})).toThrow();
  }
  for(const change of [{date:'2027-11-30'},{currency:'USD' as const},{amount:'0.00'},{version:4}]){
    expect(()=>verifyChoice({...view,bankLines:[{...bank,...change}]},c)).toThrow();
  }
  for(const change of [{incoming:!arrives},{amount:'10.24'},{paidMxn:'10.24'},{targetBank:bank},
    {yearTransfer:{...plan.payment!.yearTransfer!,destination:id()}}]){
    expect(()=>verifyPayment(x,{...plan,payment:{...plan.payment!,...change}},choice)).toThrow();
  }
  expect(()=>verifyPayment(x,{...plan,lines:plan.lines.slice().reverse()},choice)).toThrow();
  expect(()=>verifyPayment(x,{...plan,period:2},choice)).toThrow();
});
test('Sólo ofrecer el traspaso anual con una salida viable o un pendiente real de diciembre',()=>{
  for(const arrives of [true,false]){
    const {x}=fixture(arrives);
    expect(hasYearTransfer({...x,yearTransfers:{pending:[],destinations:[]}})).toBeFalse();
    expect(hasYearTransfer({...x,closed:true})).toBeFalse();
    expect(hasYearTransfer({...x,bankLines:[]})).toBe(arrives);
    if(!arrives)expect(hasYearTransfer({...x,accounts:x.accounts.slice(0,2)})).toBeFalse();
  }
});
test('Arrastre de enero exige el saldo íntegro y la identidad de la cuenta receptora',()=>{
  const {x,bank,c}=fixture(true);
  for(const edit of [{amount:'10.26'},{bankId:id()},{previous:id()},{account:id()}]){
    expect(()=>verifyChoice({...x,bankLines:[{...bank,...edit}]},c)).toThrow();
  }
  expect(()=>verifyChoice({...x,accounts:x.accounts.map(a=>({...a,opening:'0'}))},c)).toThrow();
  expect(()=>verifyChoice({...x,yearTransfers:{pending:[],destinations:[]}},c)).toThrow();
});
