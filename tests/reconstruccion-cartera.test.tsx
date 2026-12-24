import { consultarDocumento } from './piloto-consulta';
import { availableTransfers, openInvoices, payForeign, valuePortfolio, usableAccounts } from '../src/lib/rebuild-documents';
import { expect,test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { verifyEntry,postingSteps,type PostingList } from '../src/lib/rebuild-posting';
import { DetallePoliza } from '../src/views/reconstruccion/ComprobanteDiario';

const id=()=>crypto.randomUUID();
type Detail=NonNullable<PostingList['pending']>['detail'];
function ledger(){
  const supplier=id(),transit=id(),loss=id(),client=id();
  const x:PostingList={simulation:true,company:'lab',run:id(),revision:0,generation:1,year:2026,book:id(),kind:'B',
    alerts:[],owner:false,closed:false,permission:'prepare',digest:'a'.repeat(64),nextBook:null,recoverable:false,
    history:[],pending:null,accounts:[
      {id:supplier,name:'Proveedor',code:'201-02-001',group:'201.02',bank:false,selectable:false,currency:'USD'},
      {id:transit,name:'Transitoria',code:'107-01-001',group:'107.01',bank:false,selectable:true,currency:'MXN'},
      {id:loss,name:'Pérdida',code:'701-01-001',group:'701.01',bank:false,selectable:true,currency:'MXN'},
      {id:client,name:'Cliente',code:'105-01-001',group:'105.01',bank:false,selectable:true,currency:'MXN'}]};
  return {x,supplier,transit,loss,client};
}
const bank={line:id(),clearing:'mov',statement:'estado',support:'soporte'};
const base={date:'2026-10-10',period:10};
const origin={id:'doc',uuid:'EXT-77',decision:'Pendiente',folio:'F-77',name:'Laboratorio',hash:'f'.repeat(64)};
test('El pago internacional verifica los centavos por separado y conserva el soporte y la versión de la revisión',async()=>{
  const {x,supplier,transit,loss}=ledger();
  const invoiceSupport=id();
  const d:Detail={...base,currency:'USD',rate:'18.50',
    invoiceSource:{...origin,foreign:true,direction:'RECIBIDO',total:'1.14',totalMxn:'21.09'},
    settlement:{kind:'foreign',...bank,invoice:origin.uuid,amount:'0.54',bookAmount:'9.99',before:'1.14',after:'0.60',
      fx:'-0.01',bankCurrency:'MXN',bankAmount:'10',paidMxn:'10.00',bankRate:'1',equivalence:'18.518518518519',
      invoiceSupport,reviewVersion:'13'},
    lines:[{account:transit,debit:'0',credit:'10'},{account:supplier,debit:'9.99',credit:'0',nominal:'0.54',rate:'18.50'},
      {account:loss,debit:'0.01',credit:'0'}]};
  expect(verifyEntry(x,d)).toBe(true);
  const doc={id:origin.id,uuid:origin.uuid,kind:'foreign' as const,foreign:true as const,direction:'RECIBIDO' as const,
    name:origin.name,folio:origin.folio,date:base.date,currency:'USD' as const,total:'1.14',balance:'1.14',warning:null};
  const transfer={line:bank.line,clearing:bank.clearing,label:'Pago',date:base.date,nominal:'10',currency:'MXN' as const,rate:'1',mxn:'10.00'};
  await consultarDocumento(q=>q.choice?{plan:d}:q.document?{document:doc.id,options:[transfer]}:{items:[doc]},async()=>{
    expect(await openInvoices(x,'EXT',0)).toEqual([doc]);
    expect(await availableTransfers(x,doc)).toEqual([transfer]);
    expect<Detail>((await payForeign(x,doc,transfer,'0.54')).plan).toEqual(d);
    await expect(payForeign(x,doc,transfer,'1.15')).rejects.toThrow();
    await expect(payForeign(x,doc,{...transfer,rate:'2'},'0.54')).rejects.toThrow();
    await expect(openInvoices(x,'',-1)).rejects.toThrow();
  });
  await consultarDocumento(q=>q.document?{document:doc.id,options:[transfer,transfer]}:{items:[doc,doc]},async()=>{
    await expect(openInvoices(x,'',0)).rejects.toThrow();
    await expect(availableTransfers(x,doc)).rejects.toThrow();
  });
  const sale={...doc,kind:undefined,direction:'EMITIDO' as const};
  const account={...x.accounts[3]!,type:'INGRESOS' as const,group:'401.01'};
  expect(usableAccounts({...x,accounts:[account]},sale,'operation')).toEqual([account]);
  const html=renderToStaticMarkup(<DetallePoliza x={x} d={d} documents={[{id:invoiceSupport,label:'Soporte de octubre'}]}/>);
  for(const t of ['Pendiente','Saldo restante 0.60 USD','Soporte de octubre','Versión de la revisión fiscal · 13',
    '18.518518518519','Diferencia cambiaria -0.01 MXN']) expect(html).toContain(t);
  if(d.settlement?.kind!=='foreign') throw Error();
  for(const change of [{after:'0.61'},{bankAmount:'11'},{fx:'0'},{invoice:'otro'},
      {equivalence:'18.5'},{equivalence:undefined},{reviewVersion:''},{invoiceSupport:'abc'}]){
    expect(verifyEntry(x,{...d,settlement:{...d.settlement,...change}})).toBe(false);
  }
  x.accounts[1]!.bank=true;
  expect(verifyEntry(x,d)).toBe(false);
});
test('Un REP agrupa facturas distintas y valida el saldo, el histórico y la suma por documento',()=>{
  const {x,client,transit}=ledger();
  const part={invoice:'A',bookRate:'1',partial:1,before:'16',after:'8',bookAmount:'8',paidMxn:'8',amount:'8',
    fx:'0',vat:'0',withheldVat:'0',bookVat:'0',bookWithheldVat:'0'};
  const d:Detail={...base,currency:'MXN',rate:'1',source:{...origin,uuid:id(),foreign:false,direction:'EMITIDO',
    total:'16',totalMxn:'16'},settlement:{kind:'group',...bank,fx:'0',amount:'16',paidMxn:'16',
    items:[part,{...part,invoice:'B'}]},lines:[{account:transit,debit:'16',credit:'0'},{account:client,debit:'0',credit:'16'}]};
  expect(verifyEntry(x,d)).toBe(true);
  const html=renderToStaticMarkup(<DetallePoliza x={x} d={d}/>);
  expect(html).toContain('Desglose de 2 facturas');
  expect(html.split('Saldo restante 8.00 MXN')).toHaveLength(3);
  if(d.settlement?.kind!=='group') throw Error();
  for(const change of [{invoice:'a'},{bookRate:'2'},{before:'22'},{amount:'9'},{paidMxn:'7.99'},{fx:'1'}]){
    const items=[part,{...part,invoice:'B',...change}];
    expect(verifyEntry(x,{...d,settlement:{...d.settlement,items}})).toBe(false);
  }
});
test('Solo la valuación aprobada libera el cierre y una constancia sin diferencia no crea partidas ficticias',async()=>{
  const {x,supplier,loss}=ledger();
  const item={account:supplier,invoice:'X',balance:'1',bookBalance:'18.50',valued:'19',fx:'-0.50'};
  const d:Detail={date:'2026-12-31',period:13,rate:'1',currency:'MXN',valuation:{rate:'19',fx:'-0.50',items:[item]},
    lines:[{account:supplier,debit:'0',credit:'0.50'},{account:loss,debit:'0.50',credit:'0'}]};
  expect(verifyEntry(x,d)).toBe(true);
  await consultarDocumento(()=>({plan:d}),async()=>{
    await expect(valuePortfolio(x,'19')).rejects.toThrow();
    const due={...x,valuationDue:true};
    expect((await valuePortfolio(due,'19')).choice).toEqual({valuation:'2026-12-31',rate:'19'});
    await expect(valuePortfolio(due,'20')).rejects.toThrow();
  });
  const zero={...d,lines:[],valuation:{rate:'18.50',fx:'0',items:[{...item,valued:'18.50',fx:'0'}]}};
  expect(verifyEntry(x,zero)).toBe(true);
  expect(renderToStaticMarkup(<DetallePoliza x={x} d={zero}/>)).toContain('constancia de revisión');
  expect(verifyEntry(x,{...d,lines:[]})).toBe(false);
  expect(verifyEntry(x,{...d,date:'2026-11-30'})).toBe(false);
  expect(verifyEntry(x,{...d,valuation:{rate:'19',fx:'0.50',items:[item]}})).toBe(false);
  x.permission='review';x.valuationDue=true;
  x.pending={request:id(),step:'prepare',kind:'close',document:id(),reason:'Verificar',detail:{}};
  expect(postingSteps(x)).toEqual(['reject']);
  x.valuationDue=false;x.valued=true;
  expect(postingSteps(x)).toEqual(['review','reject']);
  x.pending={...x.pending,kind:'entry',detail:d};
  expect(postingSteps(x)).toEqual(['reject']);
});
