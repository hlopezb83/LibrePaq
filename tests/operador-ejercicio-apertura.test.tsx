import {expect,spyOn,test} from 'bun:test';
import {conPantalla} from './piloto-dom';
import {driver,id,proof,scope} from './operador-ejercicio-datos';
import * as api from '../src/lib/rebuild-next';
import type {PaymentBank} from '../src/lib/rebuild-next-payment';
import {TraspasoApertura} from '../src/views/reconstruccion/TraspasoApertura';
import {TraspasoAnual} from '../src/views/reconstruccion/TraspasoAnual';
import {EncargosApertura} from '../src/views/reconstruccion/EncargosApertura';

const bank=(amount:string,date:string,currency:'MXN'|'USD'='MXN'):PaymentBank=>{
  const hash=(amount.startsWith('-')?'b':'c').repeat(64);
  return {amount,date,currency,line:id(),statement:id(),version:2,account:id(),previous:id(),
    bankId:id(),support:'sha256:'+hash,hash,label:'REF-109'};
};
const via=id(),liability=id();
function book(...bankLines:PaymentBank[]):api.NextDiary{
  const defaults={balance:'0',opening:'0',currency:'MXN' as const,selectable:true};
  return {...scope,book:id(),owner:false,generation:1,revision:0,nextBook:null,simulation:true,enabled:true,
    permission:'prepare',closed:false,closeBlocked:false,pending:null,history:[],alerts:[],portfolio:[],receipts:[],
    digest:'b'.repeat(64),documents:[proof],bankLines,accounts:[
      {...defaults,id:via,code:'121-01-002',name:'Fondos en tránsito',transitEligible:true},
      {...defaults,id:liability,code:'205-02-005',name:'Fondos de terceros en administración MXN',group:'205.02'},
      ...bankLines.map((b,i)=>({...defaults,id:b.account,name:b.label,currency:b.currency,code:'102-01-00'+(i+1),selectable:false}))]
  };
}

test('El traspaso de USD en otro mes exige una paridad exacta, auxiliar y verificación del usuario',()=>conPantalla(async p=>{
  const out=bank('-10.00','2026-11-30','USD'),into=bank('190.00','2026-12-01');
  const data=book(out,into),plan={date:out.date,period:11,lines:[]};
  const preview=spyOn(api,'previewNext').mockResolvedValue(plan);
  const sent:unknown[]=[];
  try{
    await p.render(<TraspasoApertura opening={data} onReady={v=>{if(v)sent.push(v);}}/>);
    const {fill,press,find,text,button}=driver(p);
    await fill({transferSource:out.line,transferTarget:into.line,transferTransit:via,transferRate:'18.99'});
    expect(text()).toContain('Verifica el tipo de cambio');
    expect(button('Verificar traspaso').disabled).toBeTrue();
    await fill({transferRate:'19'});
    expect(text()).toContain('Venta de dólares');
    await p.click(find('[name=transferVerified]'));
    preview.mockRejectedValueOnce(Error('Corte cambiado'));
    await press('Verificar traspaso');
    expect(text()).toContain('Actualiza el diario');
    expect(sent).toHaveLength(0);
    await press('Verificar traspaso');
    expect(sent).toEqual([{choice:{line:out.line,statement:out.statement,version:2,
      transfer:{line:into.line,statement:into.statement,version:2,rate:'19',transit:via,confirmTransit:true}},plan}]);
  }finally{preview.mockRestore();}
}));

test('El egreso de diciembre reserva el auxiliar y enero exige el abono exacto antes de revisar',()=>conPantalla(async p=>{
  const out=bank('-12.00','2026-12-31'),into=bank('12.00','2026-01-03');
  const x=book(out,into),packet=id();
  x.yearTransfers={destinations:[{account:into.account,bankId:into.bankId,previous:into.previous,bank:'Local',last4:'1122'}],
    pending:[{reference:'REF-023',packet,amount:'12.00',transit:via,sourceDate:'2025-12-31',sourceBankId:id(),
      bankId:into.bankId,destination:into.account,previous:into.previous}]};
  const preview=spyOn(api,'previewNext').mockResolvedValue({date:into.date,period:1,lines:[]});
  const choices:unknown[]=[];
  try{
    await p.render(<TraspasoAnual opening={x} onReady={v=>{if(v)choices.push(v.choice);}}/>);
    const {fill,find,press,text,button}=driver(p);
    const review='Revisar traspaso entre ejercicios';
    await fill({yearPacket:packet,yearBankLine:into.line});
    expect(button(review).disabled).toBeTrue();
    await p.click(find('[name=yearConfirmed]'));
    await press(review);
    expect(choices[0]).toMatchObject({line:into.line,yearTransfer:{direction:'in',packet,confirmed:true}});
    await fill({yearDirection:'out',yearBankLine:out.line,yearTarget:into.account,yearTransit:via,yearReference:' ref-109 '});
    await p.click(find('[name=yearConfirmed]'));
    preview.mockRejectedValueOnce(Error('Vigencia'));
    await press(review);
    expect(text()).toContain('Verifica el folio');
    expect(choices).toHaveLength(1);
    await press(review);
    expect(choices[1]).toMatchObject({line:out.line,yearTransfer:{direction:'out',
      destination:into.account,transit:via,reference:'REF-109',confirmed:true}});
  }finally{preview.mockRestore();}
}));

test('Los encargos se cotejan por instrucción documental y par de renglones antes de preparar pólizas',()=>conPantalla(async p=>{
  const date='2026-12-10',inflow=bank('7.50',date),outflow=bank('-7.50',date);
  const x=book(inflow,outflow);
  x.capturable=[proof.id];
  const row={ref:'SOL-12',client:'Cliente local',supplier:'Proveedor local',date,currency:'MXN' as const,
    amount:'7.50',rate:'1',deposit:inflow.line,payout:outflow.line,account:liability};
  const plan={manifest:proof.id,date,period:12,lines:[],mandates:[{...row,mxn:'7.50',depositBank:inflow,payoutBank:outflow}]};
  const preview=spyOn(api,'previewNext').mockResolvedValue(plan);
  const received:api.NextDetail[]=[];
  const changed=(v?:api.NextDetail)=>{if(v)received.push(v);};
  try{
    await p.render(<EncargosApertura x={x} onChange={changed}/>);
    const {fill,press,text,find,button}=driver(p);
    const review='Revisar instrucciones';
    await fill({nextManifest:proof.id,mandateTSV:'SOL-12'});
    await p.cambiar(find('input:not([type=checkbox])'),inflow.line);
    expect(text()).toContain(inflow.line);
    expect(text()).not.toContain(outflow.line);
    await p.click(find('[name=mandateChecked]'));
    await press(review);
    expect(text()).toContain('las diez columnas');
    expect(preview).not.toHaveBeenCalled();
    await fill({mandateTSV:[row.ref,row.client,row.supplier,date,'MXN','7.50','1',inflow.line,outflow.line,'205-02-005'].join('\t')});
    expect(button(review).disabled).toBeTrue();
    await p.click(find('[name=mandateChecked]'));
    preview.mockRejectedValueOnce(Error('Soporte sustituido'));
    await press(review);
    expect(text()).toContain('Actualiza el diario');
    await press(review);
    expect(preview.mock.calls[1]![1]).toEqual({manifest:proof.id,orders:[row]});
    expect(received).toEqual([plan]);
    await p.render(<EncargosApertura x={x} onChange={changed} plan={plan}/>);
    expect(text()).toContain('2 pólizas');
    await press('Corregir instrucciones');
  }finally{preview.mockRestore();}
}));
