import { comprobarDevolucion } from './acuse-reconstruccion';
import { expect, test } from 'bun:test';
import { matchingCharge, matchingProof, mixedSteps, readMixed, sendMixed } from '../src/lib/rebuild-mixed-services';
import { html, servicioDeOctubre } from './servicio-mixto';

const { id, item, bank, document, account, reason, base, review, comprobarPreparacion } = servicioDeOctubre();
const choice={invoice:'xml',n:2,expense:account.id,document:document.id,line:bank.line};

test('El servicio comprueba cuenta, cargo al centavo, soporte del mes y tasa por concepto',()=>{
  expect(readMixed(base,base)).toEqual(base);
  expect(matchingCharge(item,bank)).toBeTrue();
  for(const patch of [{amount:'13.99'},{amount:'14.01'},{bankId:id()},{date:'2026-11-01'}]){
    expect(matchingCharge(item,{...bank,...patch})).toBeFalse();
  }
  expect(matchingProof(item,{...document,month:202609})).toBeFalse();
  for(const change of [{book:id()},{company:'otra'},{year:2027},{simulation:false},{banks:[bank,bank]},
    {services:[item,item]},{services:[{...item,vatRate:'8'}]},{services:[{...item,other:false}]}]){
    expect(()=>readMixed({...base,...change},base)).toThrow();
  }
  expect(readMixed({...base,services:[{...item,vatRate:'8',vat:'0.97'}]},base).services[0]?.vat).toBe('0.97');
});
test('La propuesta no reserva el cargo. Solo el otro revisor puede autorizar una propuesta vigente',()=>{
  expect(mixedSteps(base)).toEqual(['prepare']);
  expect(mixedSteps({...base,owner:true})).toEqual([]);
  expect(mixedSteps({...base,permission:'read'})).toEqual([]);
  expect(mixedSteps(readMixed(review,base))).toEqual(['approve','reject']);
  expect(mixedSteps({...review,blocked:true})).toEqual(['reject']);
  expect(mixedSteps({...review,pending:{...review.pending!,mine:true}})).toEqual([]);
  expect(mixedSteps({...review,pending:{...review.pending!,stale:true}})).toEqual(['reject']);
  expect(html(base)).toContain('Servicio de internet');
  expect(html(review)).toContain('Aprobar servicio');
  expect(html(review)).toContain('Reclasificación del pago por identificar');
  expect(html(review)).toContain(document.digest);
  expect(html({...review,permission:'read'})).not.toContain('Aprobar servicio');
  expect(html({...review,blocked:true})).toContain('Devolver servicio');
});
test('Envía identidades verificadas al servidor, sin importes ni datos contables editables',async()=>{
  await comprobarPreparacion(base, { ...choice, revision: 0 }, async view => {
    for(const patch of [{n:1},{document:id()},{line:id()},{expense:id()},{invoice:'otro'}]){
      await expect(sendMixed(view,'prepare',reason,true,{...choice,...patch})).rejects.toThrow();
    }
    await expect(sendMixed(view,'prepare',reason,false,choice)).rejects.toThrow();
    await expect(sendMixed(view,'approve',reason,true,choice)).rejects.toThrow();
    expect((await sendMixed(view,'prepare',reason,true,choice)).revision).toBe(1);
  });
});

test('Devolver servicio respeta permisos y valida el acuse completo', () =>
  comprobarDevolucion(review, motivo => sendMixed(review, 'reject', motivo, false),
    'Revisa el concepto pendiente, la cuenta del gasto, el soporte y el cargo exacto del mes.',
    'El diario está ocupado. Actualiza los servicios y revisa el último acuse antes de reintentar.'));
