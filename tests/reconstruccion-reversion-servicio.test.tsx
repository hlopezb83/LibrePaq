import { expect, test } from 'bun:test';
import { readMixed, sendMixed, type MixedState } from '../src/lib/rebuild-mixed-services';
import { html, servicioDeOctubre } from './servicio-mixto';

const { id, packet, detail, reason, base, review, comprobarPreparacion } = servicioDeOctubre();
const active={packet,detail,available:true,vatLocked:false};
const posted:MixedState={...base,revision:2,banks:[],documents:[],services:[],active:[active],
  history:[{...review.history[0]!,step:'approve',request:id()},...review.history]};
const choice={reverse:packet};

test('La reversión parte de una autorización, conserva la referencia y requiere dictamen resuelto',()=>{
  expect(readMixed(posted,base)).toEqual(posted);
  expect(html(posted)).toContain('Revertir servicio');
  expect(html({...posted,permission:'read'})).not.toContain('Revertir servicio');
  expect(html({...posted,active:[{...active,vatLocked:true}]})).toContain('revierte el dictamen');
  expect(html({...posted,active:[{...active,available:false}]})).not.toContain('Revertir servicio');
  expect(html({...review,pending:{...review.pending!,detail:{...detail,reverse:packet}}})).toContain('Aprobar reversión del servicio');
  for(const patch of [{history:[]},{active:[active,active]},{active:[{...active,packet:id()}]},
    {active:[{...active,detail:{...detail,reverse:packet}}]},
    {history:[{...posted.history[0]!,packet:id(),detail:{...detail,reverse:packet}},...posted.history]}]){
    expect(()=>readMixed({...posted,...patch},base)).toThrow();
  }
});
test('Al revertir se envía únicamente el acuse de origen y la verificación de la persona',async()=>{
  await comprobarPreparacion(posted, { reverse: packet, revision: 2 }, async view => {
    for(const patch of [{available:false},{vatLocked:true},{packet:id()}]){
      await expect(sendMixed({...view,active:[{...active,...patch}]},'prepare',reason,true,choice)).rejects.toThrow();
    }
    await expect(sendMixed(view,'prepare',reason,false,choice)).rejects.toThrow();
    expect((await sendMixed(view,'prepare',reason,true,choice)).revision).toBe(3);
  });
});
