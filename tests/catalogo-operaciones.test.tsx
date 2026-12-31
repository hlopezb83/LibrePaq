import * as React from 'react';
import {MutationObserver} from '@tanstack/react-query';
import {test,expect,spyOn} from 'bun:test';
import {accounts,ledger,noop,catalogClient,editor} from './catalogo-escenarios';
import {company} from './fiscal-bancos-escenarios';
import {exercise} from './fiscal-bancos-transiciones';
import {screenState} from './fiscal-bancos-render';
import {useBorradorCuenta} from '../src/views/catalogo/useBorradorCuenta';
import {conPantalla} from './piloto-dom';
import {useEdicionDeCuenta} from '../src/views/catalogo/AccountEditorModal';
import {useCatalogoManager} from '../src/views/catalogo/useCatalogoManager';
import {useReclasificarMovimientos} from '../src/views/catalogo/useReclasificarMovimientos';
import {useSubmitLock} from '../src/hooks/useSubmitLock';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';

const bank=ledger.account;
function useDraft(){
  // Actualiza las opciones del observador al cambiar el borrador durante el render de prueba.
  const effect=spyOn(React,'useEffect').mockImplementation((mount,deps)=>{
    if(deps?.[0] instanceof MutationObserver)mount();
  });
  try{return useBorradorCuenta(company.id,accounts,false,false);}finally{effect.mockRestore();}
}

function focusScope<T>(work:()=>T){
  const prev=Object.getOwnPropertyDescriptor(globalThis,'requestAnimationFrame');
  Object.defineProperty(globalThis,'requestAnimationFrame',{configurable:true,value:noop});
  try{return work();}finally{
    if(prev)Object.defineProperty(globalThis,'requestAnimationFrame',prev);
    else Reflect.deleteProperty(globalThis,'requestAnimationFrame');
  }
}

test('El editor de cuentas conserva el borrador al cerrar, confirma el descarte e impide salir durante el guardado',()=>conPantalla(async p=>{
  let closes=0;
  let state!:ReturnType<typeof useEdicionDeCuenta>;
  function Editor({name,isSaving,grouped}:{name:string;isSaving:boolean;grouped:boolean}){
    const props={...editor,name,isSaving,onClose:()=>{closes++;}};
    state=useEdicionDeCuenta(grouped?{dialogRef:editor.dialogRef,isOpen:true,draftState:props,context:props,actions:props}:props);
    return null;
  }
  for(const grouped of [false,true]){
    const show=(name:string,isSaving=false)=>p.render(<Editor name={name} isSaving={isSaving} grouped={grouped}/>);
    await show('Gastos');
    expect(state.isDirty).toBe(false);
    await show('Gastos de viaje',true);
    expect(state.isDirty).toBe(true);
    await React.act(async()=>state.requestClose());
    expect(state.showDiscardConfirm).toBe(false);
    await show('Gastos de viaje');
    await React.act(async()=>state.requestClose());
    expect(state.showDiscardConfirm).toBe(true);
    expect(state.name).toBe('Gastos de viaje');
    expect(closes).toBe(0);
    await show('Gastos');
    await React.act(async()=>state.requestClose());
    expect(state.showDiscardConfirm).toBe(false);
    expect(closes).toBe(1);
    closes=0;
    await p.render(null);
  }
}));

test('Crear, editar y cerrar cuentas conserva nivel, moneda y accionamiento del periodo',async()=>{
  const states=focusScope(()=>exercise(useDraft,[
    s=>s.openCreateModal(),s=>s.openEditModal(accounts[1]!),
    s=>s.openCreateSubaccountModal(accounts[0]!),
    s=>s.openCreateSubaccountModal({...accounts[1]!,level:5}),
    s=>s.closeEditorModal(),
  ]));
  expect(states[1]?.isEditorOpen).toBe(true);
  expect(states[2]?.editingAccountId).toBe(bank.id);
  expect(states[2]?.initialBalanceRaw).toBe('1000');
  expect(states[3]?.parentCode).toBe(accounts[0]!.code);
  expect(states[4]?.level).toBe(3);
  expect(states[5]?.isEditorOpen).toBe(false);
  const held=screenState(()=>useBorradorCuenta(company.id,accounts,true,false));
  await expect(held.saveAccountMutation.mutateAsync()).rejects.toThrow('bloqueado');
  const invalid=exercise(useDraft,[s=>s.setInitialBalanceRaw('10..25')]);
  await expect(invalid.at(-1)!.saveAccountMutation.mutateAsync()).rejects.toThrow('saldo inicial válido');
});

test('Solo se acepta la edición confirmada y dirigida a una cuenta del catálogo activo',async()=>{
  let updated=false;
  const api=async()=>({updated});
  const a=spyOn(localApiClient,'updateAccount').mockImplementation(api);
  const b=spyOn(supabaseCloudApi,'updateAccount').mockImplementation(api);
  const create=async()=>({id:'otra',code:'102-01-003',name:'Otra'});
  const c=spyOn(localApiClient,'createAccount').mockImplementation(create);
  const d=spyOn(supabaseCloudApi,'createAccount').mockImplementation(create);
  try{
    const edit=(row=accounts[1]!)=>focusScope(()=>exercise(useDraft,[
      s=>s.openEditModal(row),s=>s.setInitialBalanceRaw('1,250.21')
    ]).at(-1)!.saveAccountMutation.mutateAsync());
    await expect(edit({...accounts[1]!,id:'ajena'})).rejects.toThrow('catálogo activo');
    await expect(edit()).rejects.toThrow('confirmar');
    updated=true;
    expect(await edit()).toEqual({updated:true});
    expect([...a.mock.calls,...b.mock.calls].map(call=>call[1].initialBalance)).toEqual([1250.21,1250.21]);
    const created=focusScope(()=>exercise(useDraft,[s=>s.openCreateModal(),s=>s.setName('Otra')]));
    expect(await created.at(-1)!.saveAccountMutation.mutateAsync()).toEqual(await create());
  }finally{a.mockRestore();b.mockRestore();c.mockRestore();d.mockRestore();}
});

test('No elimina una cuenta de otro catálogo',async()=>{
  const state=exercise(useCatalogoManager,[],catalogClient())[0]!;
  await expect(state.deleteAccountMutation.mutateAsync('ajena')).rejects.toThrow('catálogo activo');
  let result={deleted:false,hasMovements:true,hasChildren:false,hasInitialBalance:false};
  const a=spyOn(localApiClient,'deleteAccount').mockImplementation(async()=>result);
  const b=spyOn(supabaseCloudApi,'deleteAccount').mockImplementation(async()=>result);
  try{
    for(const data of [{},{hasMovements:false,hasChildren:true},{hasChildren:false,hasInitialBalance:true},
      {hasInitialBalance:false},{deleted:true}]){
      result={...result,...data};
      expect(await state.deleteAccountMutation.mutateAsync(bank.id)).toEqual(result);
    }
    expect(a.mock.calls.length+b.mock.calls.length).toBe(5);
  }finally{a.mockRestore();b.mockRestore();}
});

test('Reclasificar valida permisos, origen, destino y periodos del rango antes de enviar',async()=>{
  const errors:string[]=[];
  let completed=0;
  const opts={companyId:company.id,currentYear:2025,fromAccountId:bank.id,toAccountId:'destino',minPeriod:1,maxPeriod:10,
    isReadOnlyClient:false,overlapsLockedPeriod:false,lockedPeriodsLabel:'P05',onClose:()=>{completed++;},
    setFormError:(msg:string)=>errors.push(msg)};
  const run=(extra:Partial<typeof opts>)=>screenState(()=>useReclasificarMovimientos({...opts,...extra,submitLock:useSubmitLock()})).mutateAsync();
  let n=1;
  const api=async()=>({updatedMovementsCount:n,affectedPolizasCount:n});
  const a=spyOn(localApiClient,'reclassifyAccountMovements').mockImplementation(api);
  const b=spyOn(supabaseCloudApi,'reclassifyAccountMovements').mockImplementation(api);
  try{
    await expect(run({isReadOnlyClient:true})).rejects.toThrow('lectura');
    await expect(run({overlapsLockedPeriod:true})).rejects.toThrow('P05');
    await expect(run({fromAccountId:''})).rejects.toThrow('Selecciona');
    await expect(run({fromAccountId:opts.toAccountId})).rejects.toThrow('distintas');
    expect(errors).toHaveLength(4);
    expect(completed).toBe(0);
    expect(await run({})).toEqual(await api());
    n=0;
    expect(await run({})).toEqual(await api());
    expect(completed).toBe(2);
    const calls=[...a.mock.calls,...b.mock.calls];
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toMatchObject({companyId:company.id,periodFrom:1,periodTo:10});
  }finally{a.mockRestore();b.mockRestore();}
});
