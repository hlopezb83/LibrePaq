import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { getRequiredSupabase } from '../src/lib/supabase';
import { cashReceipt, cashRequest, sendCashRequest } from '../src/lib/rebuild-cash';
import type { RebuildComparison } from '../src/shared/rebuild-comparison';
import { admiteSoporte, TrabajoBancario, opcionesDistribucion, limitarDistribucion } from '../src/views/reconstruccion/TrabajoBancario';
import { SelectorPartida, filtrarPartidas, indicePartida } from '../src/views/reconstruccion/SelectorPartida';
import { withLocalQueries } from './supabase-lecturas-locales';

const proof='sha256:'+'d'.repeat(64);

test('Las listas de volumen se acotan sin perder la búsqueda de la última referencia',()=>{
  const options=Array.from({length:1561},(_,i)=>indicePartida(String(i+1),
    'Póliza '+(i+1)+' · 2026-10-04 · MXN · 1,450.25 · Cuenta 003'));
  const render=(n:number)=>renderToStaticMarkup(<SelectorPartida name="line0" label="Movimiento disponible"
    options={options.slice(0,n)} hint="Buscar por cuenta" />);
  const small=render(25);
  expect(small).not.toContain('type="search"');
  expect(small).toContain('name="line0"');
  const html=render(1561);
  expect(html.match(/<option /g)).toHaveLength(26);
  expect(html).toContain('type="search"');
  expect(html).toContain('aria-controls=');
  expect(html).toContain('aria-describedby=');
  expect(html).toContain('role="status"');
  expect(html).toContain('1 a 25 de 1561 resultados');
  expect(html).not.toContain('Póliza 1561');
  expect(filtrarPartidas(options,'   1450.25 poliza 1561 003 mxn 2026-10   ')).toEqual([options.at(-1)!]);
  expect(filtrarPartidas(options,'otra-empresa')).toHaveLength(0);
  expect(filtrarPartidas(options,'  ')).toBe(options);
});

test('El cierre de diciembre anterior respalda altas, aperturas y tránsitos, incluidas sus revisiones',()=>{
  for(const action of ['bank','opening','reviewOpening','clearTransit','reviewTransit','record','allocate','reviewGroup'] as const) {
    expect(admiteSoporte(2026,action,202512)).toBe(!['record','allocate','reviewGroup'].includes(action));
    for (let m=1;m<=12;m++) expect(admiteSoporte(2026,action,202600+m)).toBe(true);
    for (const other of [202412,202511,202513,202600,202601.5,202613,202701,NaN]) {
      expect(admiteSoporte(2026,action,other)).toBe(false);
    }
  }
});

const model: RebuildComparison = {
  company:'qa-bancos',year:2026,run:crypto.randomUUID(),revision:4,
  sourceDigest:'a'.repeat(64),sourceChanged:false,simulation:true,permission:'prepare',
  capturedAt:'2026-01-01T00:00:00Z',request:null,receiptRevision:null,
  books:{snapshot:{id:crypto.randomUUID(),accounts:[],journals:0},draft:{id:crypto.randomUUID(),accounts:[],journals:0}},
  cash:{lines:[],groups:[],openings:[],movements:[],clearances:[]}
};

test('El primer movimiento acota la cuenta y el sentido y admite parciales compatibles',()=>{
  const line={id:'a',accountId:'mx',currency:'MXN' as const,date:'2026-01-01',sourceKey:'uno',
    amount:'100.00',remaining:'70.00',reserved:'10',applied:'20'};
  const movement={id:'cargo',journal:'poliza',amount:'100.00',remaining:'75',reserved:'0',applied:'25',posted:false};
  const choices=opcionesDistribucion({...model.cash!,lines:[
    line,{...line,id:'b',sourceKey:'dos'},{...line,id:'c',sourceKey:'tres',amount:'-100.00'},
    {...line,id:'d',sourceKey:'cuatro',accountId:'otra'},
    {...line,id:'e',sourceKey:'cinco',accountId:'usd',currency:'USD'},
    {...line,id:'f',sourceKey:'seis',remaining:'0.00'},
    {...line,id:'g',sourceKey:'siete',accountId:'usd',currency:'USD',reserved:'0.00'}],
    movements:[{...movement,direction:'in'},{...movement,id:'abono',direction:'out'},
      {...movement,id:'sin saldo',remaining:'0.00'},{...movement,id:'aplicada',posted:true}]
  },new Map([['mx','001'],['otra','002'],['usd','003']]));
  expect(choices.lines.map(x=>x.id)).toEqual(['a','b','c','d','g']);
  expect(limitarDistribucion(choices,'').movements.map(x=>x.id)).toEqual(['cargo','abono']);
  expect(limitarDistribucion(choices,'a').lines.map(x=>x.id)).toEqual(['a','b']);
  expect(limitarDistribucion(choices,'a').movements.map(x=>x.id)).toEqual(['cargo']);
  expect(limitarDistribucion(choices,'c').movements.map(x=>x.id)).toEqual(['abono']);
  expect(limitarDistribucion(choices,'g').lines.map(x=>x.id)).toEqual(['g']);
});

test('Un acuse auténtico debe corresponder al envío, versión, ejercicio y revisión aprobados', async()=>{
  const req=cashRequest(model,'record',proof,{ revision:1,run:'otro',amount:'-10.00' });
  expect(req.p_data).toMatchObject({ revision:4,run:model.run,evidence:proof,amount:'-10.00' });
  const result={...model,revision:5,request:req.p_data.request,receiptRevision:5};
  expect(cashReceipt(req,result).revision).toBe(5);
  for(const wrong of [{run:crypto.randomUUID()},{year:2027},{company:'otro'},{request:crypto.randomUUID()},
    {receiptRevision:6},{cash:undefined},{revision:3}]) {
    expect(()=>cashReceipt(req,{...result,...wrong})).toThrow();
  }
  const calls:unknown[]=[];
  await withLocalQueries((url,init)=>{
    expect(url.pathname).toBe('/rest/v1/rpc/rebuild_exercise');
    calls.push(JSON.parse(String(init?.body)));
    if(calls.length===1) return Response.json(result);
    return Response.json({message:'Permiso revocado',code:'42501'},{status:403});
  },async()=>{
    const db=getRequiredSupabase();
    expect((await sendCashRequest(db,req)).request).toBe(req.p_data.request);
    await expect(sendCashRequest(db,req)).rejects.toThrow('Permiso revocado');
  });
  expect(calls).toEqual([req,req]);
});

test('La preparación, la decisión y la consulta tienen controles separados',()=>{
  const show=(m:RebuildComparison)=>renderToStaticMarkup(<TrabajoBancario model={m} evidence={[]}
    execute={async()=>m} onReceipt={()=>{throw Error('Una lectura no puede confirmar');}}/>);
  expect(show(model)).toContain('Registrar línea bancaria');
  expect(show(model)).not.toContain('Revisar distribución');
  const review={...model,permission:'review' as const};
  expect(show(review)).toContain('Revisar distribución');
  expect(show(review)).not.toContain('Registrar línea bancaria');
  expect(show({...model,permission:'read'})).toBe('');
  expect(show({...model,sourceChanged:true})).not.toContain('<form');
  expect(()=>cashRequest(model,'reviewOpening',proof,{})).toThrow();
  expect(()=>cashRequest(review,'opening',proof,{})).toThrow();
  expect(()=>cashRequest({...model,sourceChanged:true},'allocate',proof,{})).toThrow();
  expect(()=>cashRequest(model,'record','sin referencia',{})).toThrow();
});
