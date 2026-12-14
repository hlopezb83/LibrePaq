import React from 'react';
import { useToast } from '../src/context/ToastContext';
import {
  useAjustesFiscalParams, getSharedPtuDraft, setSharedPtuDraft, getSharedIvaRetDraft, setSharedIvaRetDraft
} from '../src/views/ajustes/useAjustesFiscalParams';
import { MutationObserver } from '@tanstack/react-query';
import { expect, mock, spyOn, test } from 'bun:test';
import { company } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { useFichaEmpresa } from '../src/views/ajustes/useFichaEmpresa';
import { useOperacionesEmpresa } from '../src/views/ajustes/useOperacionesEmpresa';
import { useSegmentosNegocio } from '../src/views/ajustes/BusinessSegmentsCard';
import { normalizeDecimalDraft } from '../src/views/ajustes/decimalFiscal';
import { formatMetadataSummary } from '../src/views/ajustes/formatoBitacora';
import { makeFielDropHandlers } from '../src/views/ajustes/archivosEfirma';
import type { DragEvent } from 'react';

test('Ficha fiscal de la empresa activa, cambios locales y descarte',async()=>{
  const save=mock<typeof localApiClient.updateCompany>().mockResolvedValue(company);
  const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'updateCompany').mockImplementation(save));
  try{
    const phases=exercise(()=>useFichaEmpresa(true),[
      state=>{state.setCompName('Ejemplo');state.setCompCp('1');state.setCompRfc('error');},
      state=>state.resetCompanyForm(),
    ],undefined,deps=>deps.length===1 && deps[0]===company);
    expect(phases.map(s=>[s.isCompanyDirty,s.isCpValid,s.isRfcValid])).toEqual([
      [false,true,true],[true,false,false],[false,true,true]
    ]);
    await phases[0]!.updateCompanyMutation.mutateAsync();
    expect(save.mock.calls[0]).toEqual([company.id,{name:company.name,rfc:company.rfc,
      regimenFiscal:company.regimenFiscal,codigoPostal:company.codigoPostal}]);
    const [read]=exercise(()=>useFichaEmpresa(false),[]);
    await expect(read!.updateCompanyMutation.mutateAsync()).rejects.toThrow(/Contador/);
    expect(save).toHaveBeenCalledTimes(1);
  }finally{spies.forEach(s=>s.mockRestore());}
});

test('El candado respeta empresa, año y mes y evita solicitudes concurrentes',async()=>{
  const set=mock<typeof localApiClient.setPeriodLock>().mockImplementation(async p=>({...p,notes:p.notes??'',lockedAt:null}));
  const del=mock<typeof localApiClient.deleteCompany>().mockResolvedValue({deleted:true});
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'setPeriodLock').mockImplementation(set),
    spyOn(api,'deleteCompany').mockImplementation(del),
  ]);
  try{
    // En SSR React no se suscribe. Activar el observador real permite que se ejecuten los onSettled.
    const send = MutationObserver.prototype.mutate;
    const off:Array<()=>void>=[];
    const listener=spyOn(MutationObserver.prototype,'mutate').mockImplementation(function(this:MutationObserver,...args){
      if(!this.hasListeners())off.push(this.subscribe(()=>{}));
      return send.apply(this,args);
    });
    try {
      const [s]=exercise(()=>useOperacionesEmpresa(true,true),[]);
      const period=s!.togglePeriodLockMutation;
      await Promise.allSettled([period.mutateAsync(true),period.mutateAsync(false)]);
      expect(set).toHaveBeenCalledTimes(1);
      expect(set.mock.calls[0]?.[0]).toMatchObject({companyId:company.id,ejercicio:2025,periodo:10,isLocked:true});
      await period.mutateAsync(false);
      expect(set.mock.calls[1]?.[0].isLocked).toBe(false);
      const [read]=exercise(()=>useOperacionesEmpresa(false,false),[]);
      await expect(read!.togglePeriodLockMutation.mutateAsync(true)).rejects.toThrow(/Contador/);
      await expect(read!.deleteCompanyMutation.mutateAsync(company.id)).rejects.toThrow(/empresa/);
      expect(del).not.toHaveBeenCalled();
      expect(set).toHaveBeenCalledTimes(2);
      await Promise.all([
        new Promise<void>(resolve=> {
          s!.deleteCompanyMutation.mutate(company.id,{onSettled:()=>resolve()});
          s!.deleteCompanyMutation.mutate(company.id);
        }),
        new Promise<void>(resolve=> {
          period.mutate(true,{onSettled:()=>resolve()});
          period.mutate(false);
        }),
      ]);
      expect(del).toHaveBeenCalledTimes(1);
      expect(set).toHaveBeenCalledTimes(3);
      await period.mutateAsync(false);
      expect(set).toHaveBeenCalledTimes(4);
    } finally { listener.mockRestore();off.forEach(unsubscribe=>unsubscribe()); }
  }finally{spies.forEach(s=>s.mockRestore());}
});

test('Las cuentas en consulta no escriben segmentos',async()=>{
  const [s]=exercise(()=>useSegmentosNegocio({companyId:company.id,isReadOnly:true}),[]);
  await expect(s!.deleteMutation.mutateAsync('x')).rejects.toThrow(/solo lectura/);
  await expect(s!.saveMutation.mutateAsync()).rejects.toThrow(/solo lectura/);
});

test('Importes fiscales, coeficientes y bitácora estructurada',()=>{
  expect(normalizeDecimalDraft('12.0456')).toBe('12.0456');
  expect(normalizeDecimalDraft('1.05',1)).toBe('1');
  const metadata = formatMetadataSummary({id:'a',partidas:['IVA','ISR'],sub:{tipo:'DIARIO'},pagado:false});
  expect(metadata).not.toContain('[object Object]');
  expect(metadata).toContain('IVA');
});

test('El destino de e.firma reconoce extensión, rechaza otro formato y respeta la consulta',()=>{
  const actions:string[]=[];
  const file = new File(['prueba'],'prueba.CER');
  const dropped = (input?:File) => ({
    preventDefault:()=>{},dataTransfer:{files:input?[input]:[],dropEffect:'none'},
    currentTarget:{contains:()=>false},relatedTarget:null,
  } as unknown as DragEvent<HTMLLabelElement>);
  for(const locked of [true,false]){
    const h=makeFielDropHandlers('.cer',locked,f=>actions.push(f?.name??''),
      (ext,name)=>actions.push(name+' no es '+ext),target=>actions.push(target??'fin'));
    const e=dropped(file);
    h.onDragEnter(e);h.onDragOver(e);h.onDragLeave(e);
    expect(e.dataTransfer.dropEffect).toBe(locked?'none':'copy');
    h.onDrop(dropped());h.onDrop(dropped(new File(['prueba'],'incorrecto.key')));h.onDrop(e);
    if(locked) expect(actions).toEqual([]);
  }
  expect(actions).toEqual(['.cer','.cer','fin','fin','fin','incorrecto.key no es .cer','fin','prueba.CER']);
});

test('Cambiar de periodo limpia los borradores de destino y conserva los de otras empresas',()=>{
  const id='ajuste-prueba';
  const key=[id,2026,5] as const;
  const other=['ajuste-segunda',2026,5] as const;
  for(const [companyId,year,period] of [key,other]) {
    setSharedPtuDraft(companyId,year,period,'291');
    setSharedIvaRetDraft(companyId,year,period,'307');
  }
  const effects:React.EffectCallback[]=[];
  const mounted=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
    if(deps?.[0]===id && deps[1]===2026 && deps[2]===5) effects.push(fn);
  });
  try{
    exercise(()=>useAjustesFiscalParams(...key,true,useToast()),[]);
    for(const effect of effects)effect();
    expect(getSharedPtuDraft(...key)).toBe('0');
    expect(getSharedIvaRetDraft(...key)).toBe('0');
    expect(getSharedPtuDraft(...other)).toBe('291');
    expect(getSharedIvaRetDraft(...other)).toBe('307');
  } finally {
    mounted.mockRestore();
    setSharedPtuDraft(...other,'0');
    setSharedIvaRetDraft(...other,'0');
  }
});
