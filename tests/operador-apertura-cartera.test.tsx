import { expect, spyOn, test } from 'bun:test';
import { conPantalla } from './piloto-dom';
import { data, screen, id, date, digest } from './operador-apertura-datos';
import { CarteraDiario } from '../src/views/reconstruccion/CarteraDiario';
import { ComprobanteDiario } from '../src/views/reconstruccion/ComprobanteDiario';
import { AplicacionCartera } from '../src/views/reconstruccion/AplicacionCartera';
import * as docs from '../src/lib/rebuild-documents';
import * as next from '../src/lib/rebuild-next';

const invoice:docs.Invoice={id:id(),name:'Transportes externos',uuid:'INV-99',date,folio:'F99',foreign:true,
  kind:'foreign',direction:'RECIBIDO',total:'2.00',balance:'1.00',currency:'USD',warning:null};
const tx:docs.Transfer={line:id(),clearing:id(),label:'Banco MXN',nominal:'11.60',rate:'1',currency:'MXN',mxn:'11.60',date};
const search='Buscar invoices pendientes de pago';
const calc='Calcular pago de invoice';

test('Una invoice internacional se paga por el neto, separando comisión e IVA de la transferencia',async()=>{
  const {x,w,doc,usd}=data();
  const pages=spyOn(docs,'openInvoices').mockResolvedValue(Array.from({length:26},(_,i)=>({...invoice,id:i?id():invoice.id})))
    .mockResolvedValueOnce([]);
  const transfers=spyOn(docs,'availableTransfers').mockResolvedValue([tx]);
  const choice={id:invoice.id,line:tx.line,clearing:tx.clearing,applied:'0.60',fee:{amount:'1',vat:'0.16',document:doc}};
  const pay=spyOn(docs,'payForeign').mockResolvedValue({choice,plan:{date,period:12,currency:'USD',rate:'17.4',
    invoiceSource:{...invoice,hash:digest,decision:'Pendiente',totalMxn:'34.80'},
    settlement:{kind:'foreign',...tx,statement:id(),support:digest,invoice:invoice.uuid,amount:'0.60',bookAmount:'10.44',
      before:'1.00',after:'0.40',fx:'0',bankCurrency:'MXN',bankAmount:'11.60',paidMxn:'11.60',bankRate:'1',
      invoiceSupport:id(),reviewVersion:'1',equivalence:'17.4'},
    lines:[{account:usd,debit:'10.44',credit:'0',nominal:'0.60',rate:'17.4'}]}}).mockRejectedValueOnce(Error('cambió el saldo'));
  let ready:unknown;
  try {
    await conPantalla(async p=>{
      const {change,field,click,check,text,button}=screen(p);
      await p.render(<CarteraDiario x={x} documents={w.documents} valuation={false} onReady={v=>{ready=v;}}/>);
      await change('invoiceSearch',' INV-99 ');await click(search);
      expect(text()).toContain('Sin invoices con saldo');
      await click(search);await click('Siguientes');await click('Anteriores');
      expect(pages.mock.calls.map(c=>c[2])).toEqual([0,0,25,0]);
      await check('invoiceOpen');await change('foreignTransfer',tx.line);await check('feeIncluded');
      await change('feeAmount','1');await change('feeVat','0.08');await change('feeVatRate','8');
      expect(text()).toContain('119-01-008');
      await change('feeVatRate','');expect(text()).toContain('Revisa la base');
      await change('feeVat','0.16');await change('feeDocument',doc);
      await change('foreignApplied','2.01');expect(button(calc).disabled).toBe(true);
      await change('foreignApplied','0.60');expect(text()).toContain('Importe para el proveedor · 10.44 MXN');
      await click(calc);expect(ready).toBeUndefined();expect(p.root.querySelector('[role="alert"]')).not.toBeNull();
      await click(calc);expect(ready).toEqual(choice);
      expect(pay.mock.calls[1]?.slice(1)).toEqual([invoice,tx,'0.60',choice.fee]);
      expect(text()).toContain('Saldo restante 0.40 USD');
      await change('invoiceSearch','otro');expect(ready).toBeUndefined();
      transfers.mockResolvedValue([{...tx,currency:'USD',nominal:'1.00'}]);
      await click(search);await check('invoiceOpen');await change('foreignTransfer',tx.line);
      expect(field('foreignApplied').readOnly).toBe(true);
      expect(field('foreignApplied').value).toBe('1.00');
    });
  } finally {pay.mockRestore();transfers.mockRestore();pages.mockRestore();}
});

test('La valuación de cartera usa la fecha de cierre y exige un tipo de cambio válido',async()=>{
  const {x,w,usd}=data();
  const choice={valuation:'2027-12-31',rate:'19.5'};
  const value=spyOn(docs,'valuePortfolio').mockResolvedValue({choice,plan:{date:choice.valuation,period:13,currency:'MXN',
    rate:'1',lines:[],valuation:{rate:choice.rate,fx:'1',items:[{account:usd,balance:'1',bookBalance:'18.50',valued:'19.50',fx:'1',invoice:'F-1'}]}}});
  let ready:unknown;
  try{
    await conPantalla(async p=>{
      const {change,button,click,text}=screen(p);
      await p.render(<CarteraDiario x={{...x,valuationDue:true}} documents={w.documents} valuation onReady={v=>{ready=v;}}/>);
      await change('valuationRate','-1');expect(button('Calcular valuación').disabled).toBe(true);
      await change('valuationRate',choice.rate);await click('Calcular valuación');
      expect(ready).toEqual(choice);expect(text()).toContain('Valuación de cartera · 19.5');
    });
  } finally {value.mockRestore();}
});

test('Bóveda de comprobantes, selección de cuentas y REP sin duplicar la línea del banco',async()=>{
  const {x,expense,supplier}=data();
  const cfdi:docs.Candidate={...invoice,kind:'deferred',foreign:false,currency:'MXN',uuid:id()};
  const rep:docs.Candidate={...cfdi,id:id(),uuid:id(),kind:'payment',relation:cfdi.uuid};
  const page=spyOn(docs,'candidates').mockResolvedValue([cfdi,rep,...Array.from({length:24},()=>({...cfdi,id:id()}))]);
  const banks=spyOn(docs,'bankOptions').mockResolvedValue([tx]);
  const plan=spyOn(docs,'documentPlan').mockResolvedValue({date,period:12,currency:'MXN',rate:'1',
    source:{...cfdi,hash:digest,decision:null,totalMxn:'2.00'},
    lines:[{account:expense,debit:'2',credit:'0'},{account:supplier,debit:'0',credit:'2'}]});
  let ready:unknown;
  try{
    await conPantalla(async p=>{
      const {change,button,click,text,check}=screen(p);
      await p.render(<ComprobanteDiario x={x} onReady={v=>{ready=v;}}/>);
      await change('postCategory','deferred');await change('postCategory','all');await change('postSearch','  F99 ');
      await click('Buscar comprobantes');await click('Siguientes');await click('Anteriores');
      expect(page.mock.calls.map(c=>c.slice(1,3))).toEqual([['F99',0],['F99',25],['F99',0]]);
      await check('postCfdi');await change('postoperation',expense);expect(button('Calcular póliza').disabled).toBe(true);
      await change('postcounter',supplier);await click('Calcular póliza');
      expect(ready).toEqual({id:cfdi.id,operation:expense,counter:supplier});
      expect(text()).toContain('Total del comprobante');
      await p.click(p.root.querySelector('[value="'+rep.id+'"]')!);
      expect(ready).toBeUndefined();expect(text()).toContain('una transferencia por complemento');
      await change('postBankLine',tx.line);plan.mockRejectedValue(Error('REP caducado'));
      await click('Calcular póliza');expect(ready).toBeUndefined();expect(text()).toContain('Comprueba el XML del pago');
      expect(plan.mock.calls.at(-1)?.[2]).toEqual({id:rep.id,line:tx.line,clearing:tx.clearing});
    });
  } finally {plan.mockRestore();banks.mockRestore();page.mockRestore();}
});

test('La cartera de apertura conserva el saldo hasta cotejar la aplicación en las dos monedas',async()=>{
  const {y,line,usd}=data();
  const inv={invoice:'EXT-I',id:'id-i',account:usd,foreign:true,direction:'RECIBIDO' as const,name:'Flete extranjero',
    folio:'F-1',sourceYear:2026,sourceVersion:'C' as const,sourceBook:id(),sourcePacket:id(),sourceSupport:id(),
    sourceHash:digest,currency:'USD' as const,rate:'18.5',closingRate:'19',balance:'1',opening:'1',original:'1',
    partial:0,bookBalance:'19',openingMxn:'19',lastDate:'2026-10-10'};
  const preview=spyOn(next,'previewNext').mockResolvedValue({date,period:12,lines:[]}).mockRejectedValueOnce(Error('cambió'));
  let result:unknown;
  try{
    await conPantalla(async p=>{
      const {change,check,text,click,button}=screen(p);
      await p.render(<AplicacionCartera x={{...y,portfolio:[inv]}} proposal={undefined} onChange={v=>{result=v;}}>{null}</AplicacionCartera>);
      await change('nextBank',line.line);expect(text()).toContain('Sin REP compatible');
      await p.click(p.root.querySelector('[value="foreign"]')!);
      await p.click(p.root.querySelector('[value="EXT-I"]')!);
      await change('nextAmountInvoice-EXT-I','0.25');
      await change('nextPaidInvoice-EXT-I','4.99');expect(button('Revisar aplicación').disabled).toBe(true);
      await change('nextPaidInvoice-EXT-I','5.00');expect(text()).toContain('Por distribuir · 0.00 MXN');
      await click('Revisar aplicación');expect(text()).toContain('Verifica vigencia');
      await click('Revisar aplicación');expect(result).toMatchObject({choice:{line:line.line,rate:'1',
        allocations:[{invoice:'EXT-I',amount:'0.25',paid:'5.00'}]}});
      await check('feeIncluded');expect(result).toBeUndefined();expect(button('Revisar aplicación').disabled).toBe(true);
    });
  }finally{preview.mockRestore();}
});
