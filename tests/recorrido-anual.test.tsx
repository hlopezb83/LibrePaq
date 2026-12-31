import * as React from 'react';
import {MutationObserver} from '@tanstack/react-query';
import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import * as cloud from '../src/lib/supabase';
import {supabaseAnnualTax} from '../src/lib/supabase/supabase-annual-tax';
import {usePerdidasAnuales} from '../src/views/reportes/DeclaracionAnualLossesCard';
import {conPantalla} from './piloto-dom';
import {DeclaracionAnualInputsCard,useDatosAnuales} from '../src/views/reportes/DeclaracionAnualInputsCard';
import {exercise} from './fiscal-bancos-transiciones';
import {reportData} from './reportes-escenarios';

const {common,annual,losses,client}=reportData();
const params={companyId:common.company.id,ejercicio:common.ejercicio,tipoRegimenAnual:annual.determination.tipoRegimenAnual};
function submit(state:{handleSubmit:(e:React.FormEvent)=>void}){
  Reflect.apply(state.handleSubmit,undefined,[{preventDefault:()=>{}}]);
}

test('Captura anual rechaza índices en cero, descarta cambios y guarda una sola vez con precisión diferenciada',()=>{
  const onSave=mock<Parameters<typeof useDatosAnuales>[0]['onSave']>();
  const states=exercise(()=>useDatosAnuales({...params,inputs:annual.inputs,isSaving:false,onSave}),[
    s=>s.setDrafts({...s.drafts,inpcCierreActual:'0',cucaInicial:'109.25'}),
    submit,
    s=>s.handleDiscard(),
    s=>s.setDrafts({...s.drafts,inpcCierreAnterior:'131.5647',inpcCierreActual:'142.4991',cucaInicial:'1753.19'}),
    s=>{submit(s);submit(s);}
  ],client(),deps=>deps[0]===annual.inputs);
  expect(states[2]!.validationError).toContain('INPC');
  expect(states[3]!.isDirty).toBe(false);
  expect(states[3]!.validationError).toBeNull();
  expect(states[4]!.isDirty).toBe(true);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0]?.[0]).toMatchObject({companyId:params.companyId,ejercicio:2026,
    inpcCierreAnterior:131.5647,inpcCierreActual:142.4991,cucaInicial:1753.19});
});

test('Guardar bloquea el doble envío y libera la captura sin perder cambios hasta descartarlos',()=>conPantalla(async p=>{
  const saved=mock<Parameters<typeof useDatosAnuales>[0]['onSave']>();
  const changes:boolean[]=[];
  const changed=(dirty:boolean)=>{ changes.push(dirty); };
  const inputs={...annual.inputs,inpcCierreAnterior:131.5647,inpcCierreActual:142.4991,cucaInicial:250};
  const show=(isSaving:boolean)=>p.render(<DeclaracionAnualInputsCard {...params} inputs={inputs}
    isSaving={isSaving} onSave={saved} onDirtyChange={changed}/>);
  await show(false);
  const field=p.root.querySelector<HTMLInputElement>('#annual-input-cucaInicial')!;
  const form=p.root.querySelector('form')!;
  const send=()=>form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
  const index=p.root.querySelector<HTMLInputElement>('#annual-input-inpcCierreActual')!;
  for(const [input,raw,editing,normalized] of [
    [field,'$0,910.827','0910.82','910.82'],
    [index,'0143.78459','0143.7845','143.7845']
  ] as const){
    await React.act(async()=>{input.focus();});
    await p.cambiar(input,raw);
    expect(input.value).toBe(editing);
    await React.act(async()=>{input.blur();});
    expect(input.value).toBe(normalized);
  }
  expect(changes).toEqual([false,false,true]);
  await React.act(async()=>{send();send();});
  expect(saved).toHaveBeenCalledTimes(1);
  expect(saved.mock.calls[0]![0]).toMatchObject({companyId:inputs.companyId,cucaInicial:910.82,inpcCierreActual:143.7845});
  await show(true);
  await React.act(async()=>{send();});
  expect(saved).toHaveBeenCalledTimes(1);
  await show(false);
  await React.act(async()=>{send();});
  expect(saved).toHaveBeenCalledTimes(2);
  await p.click([...p.root.querySelectorAll('button')].find(el=>el.textContent?.includes('Descartar'))!);
  expect(Number(field.value)).toBe(250);
  expect(changes.at(-1)).toBe(false);
  await p.cambiar(field,'889.10');
  await p.render(<DeclaracionAnualInputsCard {...params} inputs={{...inputs,cucaInicial:640.70}}
    isSaving={false} onSave={saved} onDirtyChange={changed}/>);
  expect(Number(field.value)).toBe(640.70);
  expect(changes.at(-1)).toBe(false);
  await p.cambiar(field,'888.80');
  expect(changes.at(-1)).toBe(true);
  await p.render(null);
  expect(changes.at(-1)).toBe(false);
}));

test('El régimen define los campos editables y el acceso de consulta no guarda borradores',()=>{
  const onSave=mock(()=>{});
  for(const tipoRegimenAnual of ['PF_RESICO','PF_ART152'] as const){
    const [state,edited]=exercise(()=>useDatosAnuales({inputs:annual.inputs,tipoRegimenAnual,isSaving:false,
      isReadOnly:true,onSave}),[s=>s.setDrafts({...s.drafts,deduccionesPersonales:'260.32'}),submit]);
    expect(state!.visibleFields.some(f=>f.pmOnly)).toBe(false);
    expect(edited!.isDirty).toBe(tipoRegimenAnual==='PF_ART152');
  }
  expect(onSave).not.toHaveBeenCalled();
  const [none]=exercise(()=>usePerdidasAnuales({...params,tipoRegimenAnual:'PF_RESICO'}),[]);
  expect(none).toBeNull();
});

test('Pérdidas exige ejercicio previo y remanente acotado, aun al editar un año ya registrado',()=>{
  const states=exercise(()=>usePerdidasAnuales(params),[
    s=>{s!.setLossYear('2026');s!.setOriginalAmount('0');s!.setRemainingAmount('-1');},
    s=>submit(s!),
    s=>{s!.setLossYear('2024');s!.setOriginalAmount('180');s!.setRemainingAmount('181');},
    s=>submit(s!)
  ],client());
  expect(states[0]!.losses).toEqual(losses);
  expect(states[2]!.formErrors.year).toContain('2025');
  expect(states[2]!.formErrors.orig).toContain('mayor');
  expect(states[2]!.formErrors.rem).toContain('entre');
  expect(Object.keys(states[4]!.formErrors)).toEqual(['rem']);
});

test('La pérdida conserva empresa y ejercicio al guardar o eliminar, sin éxito falso en cierre bloqueado',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const save=spyOn(supabaseAnnualTax,'upsertFiscalLoss').mockResolvedValueOnce(losses);
  const remove=spyOn(supabaseAnnualTax,'deleteFiscalLoss')
    .mockRejectedValueOnce(Error('Periodo cerrado')).mockResolvedValueOnce([]);
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const error=spyOn(toast,'error').mockReturnValue('error');
  // React SSR no monta efectos. Actualiza únicamente las opciones de la mutación al editar los importes.
  const effects=spyOn(React,'useEffect').mockImplementation((mount,deps)=>{
    if(deps?.[0] instanceof MutationObserver)mount();
  });
  try{
    const q=client();
    const [,ready]=exercise(()=>usePerdidasAnuales(params),[
      s=>{s!.setLossYear('2024');s!.setOriginalAmount('180');s!.setRemainingAmount('169.88');s!.setNotes(' inicial ');}
    ],q);
    await ready!.saveMutation.mutateAsync();
    expect(save).toHaveBeenCalledTimes(1);
    const [companyId,payload]=save.mock.calls[0]!;
    expect(companyId).toBe(params.companyId);
    expect(payload).toMatchObject({lossYear:2024,ejercicio:2026,inpcFirstUpdateMonth:7,
      originalAmount:180,remainingAmount:169.88,notes:'inicial'});
    expect(payload.appliedAmount).toBeCloseTo(10.12,8);
    const key=['annual-tax-losses',companyId];
    expect(q.getQueryData(key)).toEqual(losses);
    const id=losses[0]!.id;
    await expect(ready!.deleteMutation.mutateAsync(id)).rejects.toThrow('cerrado');
    expect(q.getQueryData(key)).toEqual(losses);
    expect(success).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    await ready!.deleteMutation.mutateAsync(id);
    expect(remove).toHaveBeenCalledWith(companyId,id,2026);
    expect(q.getQueryData(key)).toEqual([]);
    expect(success).toHaveBeenCalledTimes(2);
    const [locked]=exercise(()=>usePerdidasAnuales({...params,isReadOnly:true}),[],client());
    await expect(locked!.saveMutation.mutateAsync()).rejects.toThrow('solo lectura');
    await expect(locked!.deleteMutation.mutateAsync(id)).rejects.toThrow('solo lectura');
    expect(save).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(2);
  }finally{
    for(const spy of [effects,active,save,remove,success,error])spy.mockRestore();
  }
});
