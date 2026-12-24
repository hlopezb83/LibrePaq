import { expect, test } from 'bun:test';
import { act } from 'react';
import { conPantalla } from './piloto-dom';
import { account,driver,id,line,opening,proof,reason,workspace } from './operador-ejercicio-datos';
import { ContenidoEjercicio } from '../src/views/reconstruccion/ContenidoEjercicio';
import { TrabajoBancario } from '../src/views/reconstruccion/TrabajoBancario';
import { SelectorPartida,indicePartida } from '../src/views/reconstruccion/SelectorPartida';
import type { CashRequest } from '../src/lib/rebuild-cash';

test('Búsqueda paginada elimina la selección al cambiar de página y conserva el foco',()=>conPantalla(async p=>{
  const options=Array.from({length:51},(_,i)=>indicePartida(String(i),'Póliza abono '+i));
  const picked:string[]=[];
  await p.render(<SelectorPartida name="line" label="Partida" hint="Importe" options={options} onChoose={v=>picked.push(v)} />);
  const {find,fill,press,text}=driver(p);
  await fill({line:'12'});
  await press('Siguientes');
  expect(text()).toContain('26 a 50 de 51');
  const select=find('select') as HTMLSelectElement;
  expect(select.value).toBe('');
  expect(document.activeElement===select).toBeTrue();
  await press('Anteriores');
  const search=find('input');
  await p.cambiar(search,'poliza 50');
  expect(text()).toContain('1 a 1 de 1');
  await fill({line:'50'});
  expect(picked).toEqual(['12','50']);
  await p.cambiar(search,'no coincide');
  expect(text()).toContain('Sin coincidencias');
  for(const key of ['Escape','ArrowDown']) {
    await act(async()=>{search.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));});
  }
  expect(text()).toContain('1 a 25 de 51');
  expect(select.value).toBe('');
}));

test('La captura prepara una apertura con tránsito y reintenta la misma solicitud cuando se pierde el acuse',()=>conPantalla(async p=>{
  const model=workspace().model!;
  model.cash!.openings=[];
  const calls:CashRequest[]=[], receipts:string[]=[];
  await p.render(<TrabajoBancario model={model} evidence={[proof]} execute={async req=>{
    calls.push(req);
    if(calls.length===1) throw Error('Se perdió el acuse');
    return {...model,request:req.p_data.request};
  }} onReceipt={x=>receipts.push(x.request!)}/>);
  const {fill,press,text}=driver(p);
  await press('Agregar partida en tránsito');
  await press('Quitar última');
  await press('Agregar partida en tránsito');
  await fill({accountId:account,date:'2026-01-01',bankBalance:'10',nominal:'12',rate:'1',mxn:'12',
    id0:'REF',amount0:'2',proof0:proof.digest,evidence:proof.digest});
  await press('Revisar datos');
  expect(calls).toHaveLength(0);
  expect(text()).toContain('Solo libro B');
  await press('Volver');
  await press('Revisar datos');
  await press('Confirmar en el borrador');
  expect(text()).toContain('Se perdió el acuse');
  await press('Confirmar en el borrador');
  expect(calls[1]).toEqual(calls[0]!);
  expect(receipts).toEqual([calls[0]!.p_data.request]);
  expect(calls[0]!.p_data.transit).toEqual([{id:'REF',amount:'2',evidence:proof.digest}]);
}));

test('Movimiento, distribución y tránsito se presentan con cuenta, sentido, importes y soporte',()=>conPantalla(async p=>{
  const model=workspace().model!;
  const requests:CashRequest[]=[];
  const {fill,press,text}=driver(p);
  await p.render(<TrabajoBancario model={model} evidence={[proof]} execute={async req=>{requests.push(req);return model;}} onReceipt={()=>{}}/>);
  async function confirm(fields:Record<string,string>){
    await fill({...fields,evidence:proof.digest});
    await press('Revisar datos');
    expect(text()).toContain(proof.label);
    await press('Confirmar en el borrador');
  }
  await confirm({operation:'record',accountId:account,date:'2026-02-01',sourceKey:'Egreso',amount:'-5.00'});
  await confirm({operation:'clearTransit',item:opening+'/REF',line,reason});
  await confirm({operation:'allocate',line0:line,movement0:'ORIG',nominal0:'2',rate0:'1',mxn0:'2',reason});
  expect(requests.map(x=>x.p_action)).toEqual(['record','clearTransit','allocate']);
  expect(requests[0]!.p_data).toMatchObject({currency:'MXN',amount:'-5.00',sourceKey:'Egreso'});
  expect(requests[1]!.p_data).toMatchObject({opening,transitId:'REF',line,reason});
  expect(requests[2]!.p_data.parts).toEqual([{line,movement:'ORIG',nominal:'2',rate:'1',mxn:'2'}]);
}));

test('El revisor comprueba el desglose y puede rechazar sin modificar la propuesta',()=>conPantalla(async p=>{
  const model=workspace('review').model!, cash=model.cash!, transit=id(), group=id();
  const candidate=id();
  cash.openings.push({...cash.openings[0]!,proposal:candidate,status:'pending'});
  cash.clearances=[{proposal:transit,opening,transitId:'REF',status:'pending',line,reason}];
  cash.groups=[{proposal:group,status:'pending',reason,parts:[{line,movement:'ORIG',nominal:'2',rate:'1',mxn:'2'}]}];
  const requests:CashRequest[]=[];
  await p.render(<TrabajoBancario model={model} evidence={[proof]} execute={async req=>{requests.push(req);return model;}} onReceipt={()=>{}}/>);
  const {fill,press,text}=driver(p);
  for(const [operation,proposal,detail] of [
    ['reviewOpening',candidate,'Saldo bancario 10.00 MXN'],
    ['reviewGroup',group,'Pendiente sin reservar'],
    ['reviewTransit',transit,'Esta operación no crea una póliza nueva']
  ] as const){
    await fill({operation,proposal,reason,decision:'reject',evidence:proof.digest});
    await press('Revisar datos');
    expect(text()).toContain(detail);
    await press('Confirmar en el borrador');
    expect(requests.at(-1)!.p_data).toMatchObject({proposal,decision:'reject',reason});
  }
}));
test('El panel integrado identifica el acuse de la operación por solicitud y descarta la selección tras cambiar de versión',()=>conPantalla(async p=>{
  const w=workspace(), m=w.model!;
  const commands:CashRequest[]=[];
  const view=()=> <ContenidoEjercicio workspace={w} period={12} busy={false}
    send={async cmd=>{
      if(cmd.action!=='cash')throw Error('Se esperaba una orden bancaria');
      commands.push(cmd.request);
      return {...m,request:cmd.request.p_data.request};
    }}/>;
  const {fill,press,text}=driver(p);
  await p.render(view());
  await fill({operation:'record',accountId:account,date:'2026-02-01',sourceKey:'Entrada',amount:'3.00',evidence:proof.digest});
  await press('Revisar datos');
  await press('Confirmar en el borrador');
  expect(commands).toHaveLength(1);
  w.model={...m,revision:2,receiptRevision:2,request:commands[0]!.p_data.request};
  await p.render(view());
  expect(text()).toContain('Operación bancaria registrada en B');
  w.model={...w.model,revision:3,receiptRevision:3,request:id()};
  await p.render(view());
  expect(text()).not.toContain('Operación bancaria registrada en B');
  expect(text()).toContain('Acuse de tu solicitud');
}));
