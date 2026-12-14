import {expect,spyOn,test} from 'bun:test';
import * as React from 'react';
import {toast} from 'sonner';
import {useToast} from '../src/context/ToastContext';
import {useBorradorDeEmpresa} from '../src/components/onboarding/useBorradorDeEmpresa';
import {exercise} from './fiscal-bancos-transiciones';
import {identity} from './identidad-escenarios';

test('Cerrar el alta descarta datos de XML, contraseña y saldos de la empresa anterior',()=>{
  const dialog=new EventTarget();
  const ref={current:null};
  Object.defineProperty(ref,'current',{value:dialog});
  const candidate={role:'RECEPTOR' as const,rfc:identity.rfc,name:identity.name,personType:identity.personType,
    codigoPostal:identity.codigoPostal,regimenFiscal:'626 - RESICO'};
  const snapshots=exercise(()=>useBorradorDeEmpresa(ref,useToast()),[
    current=>{
      current.applyXmlCandidate(candidate);
      current.setFielPassword('Temporal');
      current.setSkipFiel(false);
      current.setInitialBankBalanceDraft('1520.25');
      current.setCreateOpeningEntry(true);
      current.setStep(3);
    },
    current=>{
      expect(current.catalogPreset).toBe('RESICO_SIMPLIFIED');
      expect(current.name).toBe(candidate.name);
      expect(current.activeXmlRole).toBe('RECEPTOR');
      expect(current.canProceedStep1).toBe(true);
      expect(current.initialBankBalance).toBe(1520.25);
      expect(current.isDirty).toBe(true);
      current.handleRegimenChange(identity.regimenFiscal);
    },
    current=>{
      expect(current.catalogPreset).toBe('SAT_STANDARD');
      dialog.dispatchEvent(new Event('close'));
    }
  ],undefined,deps=>deps[0]===ref);
  expect(snapshots.at(-1)).toMatchObject({name:'',rfc:'',codigoPostal:'',isDirty:false,step:1,
    creationFlow:'wizard',activeXmlRole:null,skipFiel:true,fielPassword:'',initialBankBalanceDraft:'',createOpeningEntry:false});
});

test('Los avisos conservan tipo y duración, y copiar el diagnóstico requiere una acción',async()=>{
  const [ctx]=exercise(useToast,[]);
  const success=spyOn(toast,'success').mockReturnValue('bien');
  const warning=spyOn(toast,'warning').mockReturnValue('alerta');
  const info=spyOn(toast,'info').mockReturnValue('aviso');
  const error=spyOn(toast,'error').mockReturnValue('fallo');
  const dismiss=spyOn(toast,'dismiss').mockReturnValue('fallo');
  const original=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const copies:string[]=[];
  try {
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{
      userAgent:'Prueba',clipboard:{writeText:async(text:string)=>{copies.push(text);}}
    }});
    for(const type of ['success','error','warning','info'] as const){
      ctx!.showToast({type,title:'Mensaje'});
    }
    expect(ctx!.success('Guardado')).toBe('bien');
    expect(ctx!.warning('Falta RFC')).toBe('alerta');
    expect(ctx!.info('Consulta')).toBe('aviso');
    expect(warning.mock.calls.at(-1)?.[1]?.duration).toBe(6000);
    expect(ctx!.error('Sin datos','Reintentar',{enableCopyReport:false})).toBe('fallo');
    expect(error.mock.calls.at(-1)?.[1]?.action).toBeUndefined();
    ctx!.error('Sin datos',{description:'Reintentar',reportData:{ref:'prueba'},duration:3500});
    const options=error.mock.calls.at(-1)?.[1];
    expect(options?.duration).toBe(3500);
    expect(copies).toHaveLength(0);
    const action=options?.action;
    if(!action||typeof action!=='object'||React.isValidElement(action)||!('onClick' in action))throw Error('Falta acción');
    Reflect.apply(action.onClick,undefined,[{}]);
    await Promise.resolve();
    expect(copies).toHaveLength(1);
    expect(JSON.parse(copies[0]!)).toMatchObject({title:'Sin datos',message:'Reintentar',reportData:{ref:'prueba'}});
    ctx!.dismissToast('fallo');
    expect(dismiss).toHaveBeenCalledWith('fallo');
  }finally{
    if(original)Object.defineProperty(globalThis,'navigator',original);else Reflect.deleteProperty(globalThis,'navigator');
    for(const spy of [success,warning,info,error,dismiss])spy.mockRestore();
  }
});
