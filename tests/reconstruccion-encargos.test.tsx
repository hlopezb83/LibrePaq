import {mandateInput,mandateRows,parseMandateRows} from '../src/lib/rebuild-mandate-input';
import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {approvedSupports,type PaymentBank} from '../src/lib/rebuild-next-payment';
import {validMandates} from '../src/lib/rebuild-mandates';
import {readNext,nextSteps,type NextDetail,type NextDiary} from '../src/lib/rebuild-next';
import {DetalleEncargos} from '../src/views/reconstruccion/EncargosApertura';

const id=()=>crypto.randomUUID(),doc=id(),request=id(),digest='a'.repeat(64),date='2027-02-02';
const deposit:PaymentBank={account:id(),amount:'2.50',date,currency:'USD',line:id(),previous:id(),
  statement:id(),version:3,hash:digest,bankId:id(),support:'sha256:'+digest,label:'REF-DUP'};
const payout={...deposit,line:id(),amount:'-2.50'};
const order={ref:'TEST-001',client:'Cliente A',supplier:'Proveedor B',amount:'2.50',currency:'USD' as const,
  rate:'19.25',mxn:'48.13',date,account:id(),deposit:deposit.line,payout:payout.line,depositBank:deposit,payoutBank:payout};
const detail:NextDetail={manifest:doc,mandates:[order],date,period:2,lines:[]};
const pending={kind:'entry' as const,step:'prepare' as const,reason:'Folio y soporte comprobados.',packet:request,document:doc,mine:false,detail};
const x:NextDiary={simulation:true,company:'lab',year:2027,book:id(),generation:1,revision:1,nextBook:null,closed:false,enabled:true,
  permission:'review',owner:false,closeBlocked:true,alerts:[],portfolio:[],receipts:[],bankLines:[deposit,payout],digest,manifests:[doc],
  documents:[{kind:'support',label:'Soporte',month:202702,id:doc,digest:'sha256:'+'c'.repeat(64)}],
  accounts:[
    {id:deposit.account,name:'Banco',currency:'USD',balance:'20',opening:'20',code:'102-01-002',selectable:false},
    {id:order.account,name:'Fondos de terceros en administración USD',group:'205.02',currency:'USD',balance:'0',opening:'0',code:'205-02-102',selectable:true}],
  pending,history:[{...pending,revision:1,actor:id(),request,at:'2027-02-03T12:30:00Z'}]};

test('Separación de firmas, importes en MXN y reserva del PDF en todos los selectores',()=>{
  expect(nextSteps(readNext(x,x))).toEqual(['approve','reject']);
  expect(nextSteps({...x,pending:{...pending,mine:true}})).toEqual([]);
  for (const only of [true,false])expect(approvedSupports(x,only).has(doc)).toBeTrue();
  const html=renderToStaticMarkup(<DetalleEncargos x={x} d={detail}/>);
  for (const key of [deposit.line,payout.line,'2 pólizas','48.13','205-02-102',order.client,order.supplier])expect(html).toContain(key);
});
test('Una instrucción no admite importe, día, contraparte, grupo o renglón sustituido',()=>{
  for(const patch of [{mxn:'48.12'},{date:'2027-01-02'},{supplier:order.client},{deposit:payout.line},
    {payoutBank:{...payout,amount:'2.50'}},{rate:'19'},{account:deposit.account}]){
    expect(validMandates(x,{...detail,mandates:[{...order,...patch}]})).toBeFalse();
  }
  expect(validMandates(x,{...detail,mandates:[order,{...order,ref:'TEST-002'}]})).toBeFalse();
  for(const group of ['205.01','205.03'])expect(validMandates({...x,accounts:x.accounts.map(a=>({...a,group}))},detail)).toBeFalse();
  for(const patch of [{version:4},{hash:'d'.repeat(64)},{statement:id()},{line:id()},{account:id()}]){
    expect(()=>readNext({...x,bankLines:[deposit,{...payout,...patch}]},x)).toThrow();
  }
  expect(()=>readNext({...x,manifests:[]},x)).toThrow();
  const changed={...x,bankLines:[],manifests:[],alerts:['Cambio de soporte']};
  expect(nextSteps(readNext(changed,x))).toEqual(['reject']);
});

test('Captura tabulada con identidad explícita, sin asignación por importe',()=>{
  const view={...x,capturable:[doc],manifests:[]};
  const text=[order.ref,order.client,order.supplier,order.date,'USD',order.amount,order.rate,
    order.deposit,order.payout,'205-02-102'].join('\t');
  const rows=parseMandateRows(view,text+'\r\n');
  expect(rows).toEqual(mandateRows(detail));
  expect(mandateInput(view,doc,rows)).toEqual({manifest:doc,orders:rows,checked:true,support:x.documents[0]!.digest});
  expect(nextSteps(readNext(view,view))).toEqual(['approve','reject']);
  for(const data of [text+'\tfalso',text.replace('205-02-102','205-02-100'),text.replace(order.ref,'=SUM(A1)'),
    text.replace(order.amount,'2,50'),text.replace(order.amount,'2.5'),Array(31).fill(text).join('\n')]){
    expect(()=>parseMandateRows(view,data)).toThrow();
  }
  expect(()=>mandateInput(view,doc,rows.concat(rows))).toThrow();
  expect(()=>mandateInput(view,id(),rows)).toThrow();
  expect(()=>mandateInput(x,doc,rows)).toThrow();
  for(const v of [{date:'2027-02-03'},{amount:'2.49'},{deposit:payout.line},{supplier:order.client},{rate:'1'}]){
    expect(()=>mandateInput(view,doc,[{...rows[0]!,...v}])).toThrow();
  }
});
