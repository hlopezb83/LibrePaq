import { test, expect, spyOn } from 'bun:test';
import * as React from 'react';
import {
  DEFAULT_SUELDOS_605_INPUTS, normalizeSueldos605ManualInputs, loadSueldos605ManualInputs,
  saveSueldos605ManualInputs, useSueldos605ManualInputs
} from '../src/lib/regime-605-mode';
import { screenState } from './fiscal-bancos-render';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { reportData } from './reportes-escenarios';
import { setGuestDemoMode,isGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';

async function browser(testFn:(store:Map<string,string>,win:EventTarget)=>Promise<void>,cloud=false){
  const store=new Map<string,string>();
  const win=Object.assign(new EventTarget(),{location:{hostname:'localhost',search:cloud?'?cloud=true':''}});
  const local={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)};
  const initial=['window','localStorage'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)] as const);
  const demo=isGuestDemoMode();
  try{
    Object.defineProperty(globalThis,'window',{configurable:true,value:win});
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:local});
    setGuestDemoMode(false);
    await testFn(store,win);
  }finally{
    setGuestDemoMode(demo);
    for(const [key,d] of initial)if(d)Object.defineProperty(globalThis,key,d);else Reflect.deleteProperty(globalThis,key);
  }
}

test('605 separa datos por empresa y ejercicio y tolera la caché dañada',()=>browser(async store=>{
  const values=normalizeSueldos605ManualInputs({interesesHipotecariosD05:500.13,isrRetenidoBancos614:-3});
  expect(values.isrRetenidoBancos614).toBe(0);
  saveSueldos605ManualInputs('a',2026,values);
  expect(loadSueldos605ManualInputs('a',2026)).toEqual(values);
  expect(loadSueldos605ManualInputs('b',2026)).toEqual(DEFAULT_SUELDOS_605_INPUTS);
  expect(loadSueldos605ManualInputs('a',2025)).toEqual(DEFAULT_SUELDOS_605_INPUTS);
  store.set('librepaq_605_inputs_a_2026','malformado');
  expect(loadSueldos605ManualInputs('a',2026)).toEqual(DEFAULT_SUELDOS_605_INPUTS);
  store.set('librepaq_605_inputs_a_2026',JSON.stringify({
    interesesHipotecariosD05:'N/D',isrRetenidoBancos614:{},interesesBancarios614:'10.35',nivelColegiaturaD10:'NO_EXISTE',
  }));
  expect(loadSueldos605ManualInputs('a',2026)).toEqual({...DEFAULT_SUELDOS_605_INPUTS,interesesBancarios614:10.35});
}));

test('El formulario 605 escucha los cambios locales, guarda y libera su suscripción',()=>browser(async(_,win)=>{
  const remove=spyOn(win,'removeEventListener');
  const effects:React.EffectCallback[]=[];
  const hooks=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
    if(deps?.[0]==='a' && deps?.[1]===2026)effects.push(fn);
  });
  const run=()=>screenState(()=>useSueldos605ManualInputs('a',2026));
  const state=(()=>{try{return run();}finally{hooks.mockRestore();}})();
  const clean=effects.map(f=>f());
  try{
    expect(state.isSaving).toBe(false);
    expect(state.inputs).toEqual(DEFAULT_SUELDOS_605_INPUTS);
    await state.updateInputs({...state.inputs,interesesBancarios614:783});
    expect(loadSueldos605ManualInputs('a',2026).interesesBancarios614).toBe(783);
  }finally{
    for(const fn of clean)if(fn)fn();
  }
  expect(remove).toHaveBeenCalledTimes(1);
  remove.mockRestore();
}));

test('El formulario 605 hidrata el ejercicio elegido y deja de escuchar al desmontar',async()=>{
  const {annual}=reportData();
  await browser(async()=>{
    const get=spyOn(supabaseAnnualTax,'getAnnualTaxSummary').mockResolvedValue({...annual,inputs:{
      ...annual.inputs,companyId:'a',ejercicio:2026,sueldos605Inputs:{...DEFAULT_SUELDOS_605_INPUTS,interesesBancarios614:142},
    }});
    const effects:React.EffectCallback[]=[];
    const hook=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
      if(deps?.[0]==='a' && deps?.[1]===2026)effects.push(fn);
    });
    try{
      screenState(()=>useSueldos605ManualInputs('a',2026));
      const clean=effects.map(fn=>fn());
      try{
        await new Promise(resolve=>setTimeout(resolve,0));
        expect(get).toHaveBeenCalledWith('a',2026);
        expect(loadSueldos605ManualInputs('a',2026).interesesBancarios614).toBe(142);
      }finally{for(const fn of clean)if(fn)fn();}
    }finally{hook.mockRestore();get.mockRestore();}
  },true);
});
