import { expect, spyOn, test } from 'bun:test';
import { conPantalla } from './piloto-dom';
import { data, screen, id, date, digest, reason, sha, company } from './operador-apertura-datos';
import { ComisionIndependiente } from '../src/views/reconstruccion/ComisionIndependiente';
import { ConciliacionComisiones } from '../src/views/reconstruccion/ConciliacionComisiones';
import { ReembolsoApertura, DetalleReembolso } from '../src/views/reconstruccion/ReembolsoApertura';
import type { ProposedPayment } from '../src/views/reconstruccion/AplicacionCartera';
import * as docs from '../src/lib/rebuild-documents';
import * as next from '../src/lib/rebuild-next';
import * as match from '../src/lib/rebuild-fee-match';

function feeFixture(){
  const {y,x,w,doc,receipt,line,tax,expense,supplier}=data();
  const bank={...line,amount:'-5.80'};
  const fee={document:doc,amount:'5.00',vat:'0.80',principal:'0.00',principalMxn:'0.00',amountMxn:'5.00',vatMxn:'0.80',
    expense,vatAccount:supplier,digest:sha,status:'pending' as const,currency:'MXN' as const};
  const payment={kind:'standalone' as const,bank,fee,paidMxn:'5.80',amount:'5.80',fx:'0',rate:'1',
    currency:'MXN' as const,incoming:false,items:[]};
  const detail:next.NextDetail={payment,date,period:12,lines:[
    {account:bank.account,currency:'MXN',nominal:'5.80',rate:'1',credit:'5.80',debit:'0'},
    {account:expense,currency:'MXN',nominal:'5.00',rate:'1',debit:'5.00',credit:'0'},
    {account:supplier,currency:'MXN',nominal:'0.80',rate:'1',debit:'0.80',credit:'0'}]};
  return {y,x,w,doc,receipt,line,tax,bank,fee,detail};
}
const previewLabel='Vista previa de comisión';
test('Dos cargos de la misma cuenta en fechas diferentes requieren cotejar el IVA y confirmar las fechas',async()=>{
  const {y,doc,line,tax,detail}=feeFixture();
  const preview=spyOn(next,'previewNext').mockResolvedValue(detail).mockRejectedValueOnce(Error('ocupado'));
  let proposal:unknown;
  try{
    await conPantalla(async p=>{
      const {change,click,check,field,button,text}=screen(p);
      await p.render(<ComisionIndependiente opening={y} onReady={(v?:ProposedPayment)=>{proposal=v;}}>{null}</ComisionIndependiente>);
      await change('standaloneLine',line.line);await check('separateVat');await change('standaloneVatLine',tax.line);
      expect(field('standaloneVat').readOnly).toBe(true);
      expect(text()).toContain('Se registrarán dos pólizas');
      await change('standaloneDocument',doc);
      expect(button(previewLabel).disabled).toBe(true);
      await check('confirmVatDate');await change('feeVatRate','8');expect(button(previewLabel).disabled).toBe(true);
      await change('feeVatRate','');await click(previewLabel);
      expect(text()).toContain('Revisa el cargo');expect(proposal).toBeUndefined();
      await click(previewLabel);
      expect(proposal).toMatchObject({choice:{standalone:true,vatLine:tax.line,confirmVatDate:true,line:line.line,
        rate:'1',fee:{amount:'5.00',vat:'0.80',document:doc}}});
      await check('separateVat');expect(proposal).toBeUndefined();
    });
  }finally{preview.mockRestore();}
});

test('En el ejercicio reconstruido, el egreso conciliado se aplica a pagos por identificar con soporte exclusivo',async()=>{
  const {x,w,doc,bank,fee,detail}=feeFixture();
  const out={line:bank.line,statement:bank.statement,version:bank.version,support:bank.support,label:bank.label,
    clearing:'transitoria',rate:'1',date,currency:'MXN' as const,nominal:'5.80',mxn:'5.80'};
  const load=spyOn(docs,'availableFeeOutflows').mockResolvedValue([out]);
  const plan=spyOn(docs,'standalonePlan').mockResolvedValue({date,period:12,currency:'MXN',rate:'1',lines:detail.lines,
    settlement:{...out,kind:'standalone',bankRate:'1',bankCurrency:'MXN',bankAmount:'5.80',paidMxn:'5.80',fee}});
  let result:unknown;
  try{
    await conPantalla(async p=>{
      const {change,click,text,button}=screen(p);
      await p.render(<ComisionIndependiente annual={x} documents={w.documents} onReady={(v,m)=>{result={v,m};}}/>);
      await change('standaloneLine',bank.line);await change('standaloneDocument',doc);
      await change('standaloneAmount','5.00');await change('standaloneVat','0.79');
      expect(button(previewLabel).disabled).toBe(true);
      await change('standaloneVat','0.80');await click(previewLabel);
      expect(result).toMatchObject({v:{line:bank.line,clearing:'transitoria',fee:{document:doc}},m:12});
      expect(text()).toContain('El saldo bancario se conserva');
    });
  }finally{load.mockRestore();plan.mockRestore();}
});

test('El reembolso parcial de IVA se rastrea hasta su origen y sólo admite reversión de la aplicación vigente',async()=>{
  const {y,receipt,bank,fee,detail}=feeFixture(),packet=id(),target=id();
  const credit={...bank,line:id(),amount:'0.40',label:'Abono de IVA'};
  const history=(d:next.NextDetail,key:string,n:number,document:string):next.NextDiary['history']=>{
    const base={packet:key,kind:'entry' as const,reason,document,at:date+'T18:00:00Z'};
    return [{...base,revision:n,request:id(),actor:id(),detail:null,step:'approve'},
      {...base,revision:n-1,request:key,actor:id(),detail:d,step:'prepare'}];
  };
  const opening={...y,history:history(detail,packet,2,receipt),revision:2,bankLines:[credit]};
  const refund={packet,amount:'0.00',vat:'0.40',expense:fee.expense,vatAccount:fee.vatAccount,
    amountMxn:'0.00',vatMxn:'0.40',status:'pending' as const};
  const plan:next.NextDetail={date,period:12,lines:[],payment:{bank:credit,kind:'refund',paidMxn:'0.40',
    currency:'MXN',amount:'0.40',fx:'0',rate:'1',incoming:true,items:[],refund}};
  const preview=spyOn(next,'previewNext').mockResolvedValue(plan).mockRejectedValueOnce(Error('dictamen vigente'));
  let result:unknown;
  try{
    await conPantalla(async p=>{
      const {change,click,text,check,field}=screen(p);
      await p.render(<ReembolsoApertura opening={opening} onReady={v=>{result=v;}}/>);
      await change('refundFee',packet);await change('refundBank',credit.line);
      await change('refundAmount','0.01');await change('refundVat','0.40');
      expect(field('refundChecked').disabled).toBe(true);
      await change('refundAmount','0');await check('refundChecked');await click('Ver reembolso');
      expect(text()).toContain('primero solicita su reversión');
      await click('Ver reembolso');
      expect(result).toMatchObject({choice:{line:credit.line,refund:{amount:'0.00',vat:'0.40',packet}}});
      const after={...opening,revision:4,bankLines:[],history:[...history(plan,target,4,id()),...opening.history]};
      await p.render(<ReembolsoApertura key="after" opening={after} onReady={v=>{result=v;}}><DetalleReembolso d={plan}/></ReembolsoApertura>);
      expect(text()).toContain('El tratamiento fiscal queda pendiente');
      await check('refundReverse');await change('refundUndo',target);await check('refundChecked');await click('Ver contrapartida');
      expect(result).toMatchObject({choice:{undoRefund:target,line:credit.line}});
    });
  }finally{preview.mockRestore();}
});

test('El cotejo con el CFDI bancario exige identificar el concepto y autorizar en un segundo paso',async()=>{
  const {y,bank,fee}=feeFixture(),packet=id(),request=id();
  const invoice={id:'xml',uuid:id(),day:date,issuer:'BAN010101AAA',name:'Banco',folio:'100',digest,
    base:'5.00',vat:'0.80',items:[{n:1,description:'Comisión bancaria',base:'5.00',vat:'0.80'}]};
  const charge={...fee,packet,day:date,bank:'Banco',label:bank.label,bankId:bank.bankId,line:bank.line,valid:true};
  const header={company,year:y.year,book:y.book,simulation:true as const};
  const state:match.MatchView={...header,permission:'prepare',owner:false,fees:[charge],invoices:[invoice],
    revision:0,history:[],links:[],pending:null,blocked:false,excluded:0,watchPending:[invoice.id],digest};
  const load=spyOn(match,'loadFees').mockResolvedValueOnce(state).mockResolvedValueOnce({...state,permission:'review',
    revision:1,pending:{packet:request,reason,detail:{invoice,items:[{fee:charge,n:1}]},mine:false,stale:false}})
    .mockRejectedValue(Error('acceso'));
  const save=spyOn(match,'sendMatch').mockResolvedValueOnce({...header,step:'prepare',revision:1,request,packet:request})
    .mockResolvedValueOnce({...header,step:'approve',revision:2,request:id(),packet:request});
  let updated=0;
  try{
    await conPantalla(async p=>{
      const {change,click,button,text,check}=screen(p);
      await p.render(<ConciliacionComisiones {...header} onApproved={async()=>{updated++;}}/>);
      await click('Consultar comisiones');await change('feeInvoice',invoice.id);await change('feeConcept-'+packet,'1');
      await change('feeReason',reason);expect(button('Enviar cotejo').disabled).toBe(true);
      await check('feeVerified');await click('Enviar cotejo');await click('Volver');
      expect(save).not.toHaveBeenCalled();await click('Enviar cotejo');await click('Confirmar en el laboratorio');
      expect(save.mock.calls[0]?.slice(1)).toEqual(['prepare',reason,true,{invoice:invoice.id,items:[{packet,n:1}]}]);
      expect(text()).toContain(request);expect(updated).toBe(0);
      await check('feeVerified');await change('feeReason',reason);
      await click('Aprobar cotejo');await click('Confirmar en el laboratorio');
      expect(updated).toBe(1);expect(text()).toContain('Consulta de nuevo las comisiones');
    });
  }finally{save.mockRestore();load.mockRestore();}
});
