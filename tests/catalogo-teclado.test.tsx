import {test,expect,spyOn} from 'bun:test';
import * as React from 'react';
import {accounts,ledger,noop} from './catalogo-escenarios';
import {render,screenState} from './fiscal-bancos-render';
import {exercise} from './fiscal-bancos-transiciones';
import {manejarFila} from '../src/views/catalogo/atajosFila';
import {useCatalogoKeyboardNavigation} from '../src/views/catalogo/useCatalogoKeyboardNavigation';
import {useArbolDeCuentas,CatalogoTable} from '../src/views/catalogo/CatalogoTable';
import {ArbolDeCuentas} from '../src/views/catalogo/ArbolDeCuentas';
import {useSelectorCuenta} from '../src/components/account-picker/AccountPickerCombobox';
import {SelectorCuenta} from '../src/components/account-picker/SelectorCuenta';
import {Input} from '../src/components/ui';
import {controls} from './fiscal-bancos-elementos';
import {conPantalla} from './piloto-dom';

const props={filteredAccounts:accounts,isLoading:false,selectedAccountId:ledger.account.id,collapsedCodes:{},
    onSelectAccount:noop,onToggleNodeCollapse:noop,onOpenLedger:noop,onOpenCreateSubaccount:noop,
    onOpenEditModal:noop,confirmDeleteId:null,setConfirmDeleteId:noop,onConfirmDelete:noop,onCopyCode:noop,
    onOpenCreateModal:noop,onTriggerImport:noop,onResetFilters:noop};
const virtualRows=accounts.map((acc,index)=>({key:acc.id,index,start:index*36,end:index*36+36,lane:0,size:36}));

test('El árbol virtual distingue cuenta padre, detalle, filtros, sin datos y carga',()=>{
  const state=screenState(()=>useArbolDeCuentas(props));
  const html=render(<ArbolDeCuentas {...state} virtualRows={virtualRows} paddingTop={36} paddingBottom={72}/>);
  for(const a of accounts)expect(html).toContain('acc-row-'+a.id);
  expect(html).toContain('aria-selected="true"');
  expect(html).toContain('Contraer subcuentas');
  expect(render(<CatalogoTable {...props} isLoading/>)).toContain('Cargando catálogo');
  expect(render(<CatalogoTable {...props} filteredAccounts={[]} totalAccountsCount={0}/>)).toContain('está vacío');
  expect(render(<CatalogoTable {...props} filteredAccounts={[]} totalAccountsCount={3}/>)).not.toContain('está vacío');
});

test('Código y nombre abren el mayor una sola vez, sin activar el clic de la fila',()=>conPantalla(async p=>{
  const events:string[]=[];
  const state=screenState(()=>useArbolDeCuentas({...props,
    onOpenLedger:id=>events.push('mayor '+id), onSelectAccount:id=>events.push('cuenta '+id),
    onToggleNodeCollapse:code=>events.push('plegar '+code), onCopyCode:code=>events.push('copiar '+code)
  }));
  await p.render(<ArbolDeCuentas {...state} virtualRows={virtualRows}/>);
  const row=p.root.querySelector('#acc-row-padre')!;
  for(const selector of ['[title^="Ver Tarjeta"]','[aria-label^="Ver Libro Mayor"]']){
    await p.click(row.querySelector(selector)!);
    expect(events.splice(0)).toEqual(['cuenta padre','mayor padre']);
  }
  await p.click(row.querySelector('[aria-label^="Copiar código"]')!);
  await p.click(row.querySelector('[aria-label^="Contraer subcuentas"]')!);
  expect(events).toEqual(['copiar 102-01','plegar 102-01','cuenta padre']);
}));

test('Las flechas recorren el árbol, el cierre solo permite navegar y abrir el auxiliar',()=>{
  const events:string[]=[];
  let collapsed:Record<string,boolean>={};
  const args:Parameters<typeof manejarFila>[2]={
    filteredAccounts:accounts,selectedIndex:0,selectedAccountId:accounts[0]!.id,collapsedCodes:collapsed,
    setSelectedAccountId:id=>events.push(id??'ninguna'),
    setCollapsedCodes:fn=>{collapsed=typeof fn==='function'?fn(collapsed):fn;},
    openCreateModal:()=>events.push('alta'),openCreateSubaccountModal:a=>events.push('hija '+a.id),
    openEditModal:a=>events.push('editar '+a.id),onOpenLedger:id=>events.push('auxiliar '+id)
  };
  function key(key:string,selectedIndex=0,isPeriodLocked=false){
    Reflect.apply(manejarFila,null,[{key,ctrlKey:key==='d',altKey:key==='n',preventDefault:noop},
      null,{...args,selectedIndex,isPeriodLocked,collapsedCodes:collapsed}]);
  }
  key('ArrowLeft');
  expect(collapsed['102-01']).toBe(true);
  key('ArrowRight');
  expect(collapsed['102-01']).toBe(false);
  key('ArrowRight'); key('ArrowLeft',1); key('End');key('Home');key('Escape');
  expect(events.splice(0)).toEqual([ledger.account.id,'padre','destino','padre','ninguna']);
  key('ArrowDown',-1);key('ArrowDown',0);key('ArrowUp',1);key('ArrowUp',-1);
  expect(events.splice(0)).toEqual(['padre',ledger.account.id,'padre','padre']);
  for(const k of ['Insert','n','d','F2','Enter',' '])key(k,0,true);
  expect(events.splice(0)).toEqual(['auxiliar padre']);
  key('Insert',-1);key('n');key('d');key('F2');
  expect(events).toEqual(['alta','alta','hija padre','editar padre']);
  const unmount:Array<()=>void>=[];
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  const target=new EventTarget();
  const unsubscribe=spyOn(target,'removeEventListener');
  const perform=()=>{const side=spyOn(React,'useEffect').mockImplementation(fn=>{
    const release=fn();if(release)unmount.push(release);
  });
  try {
    Object.defineProperty(globalThis,'window',{configurable:true,value:target});
    useCatalogoKeyboardNavigation({...args,dialogRef:{current:null},ledgerAccountId:null});
    const originals=new Map<string,PropertyDescriptor|undefined>();
    class ElementStub {}
    const elements={
      document:{activeElement:null,querySelector:()=>null,getElementById:()=>({focus:noop,select:noop})},
      HTMLElement:ElementStub,HTMLInputElement:ElementStub,HTMLTextAreaElement:ElementStub,
      HTMLSelectElement:ElementStub,HTMLButtonElement:ElementStub,HTMLAnchorElement:ElementStub
    };
    try{
      for(const [key,value] of Object.entries(elements)){
        originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
        Object.defineProperty(globalThis,key,{configurable:true,value});
      }
      for(const key of ['F3','ArrowDown','ArrowRight','F2']){
        target.dispatchEvent(Object.assign(new Event('keydown'),{key}));
      }
      expect(events.slice(-3)).toEqual([ledger.account.id,ledger.account.id,'editar padre']);
    }finally{
      for(const [key,old] of originals)if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key);
    }
    for(const release of unmount)release();
    return {ok:true};
  }finally{
    side.mockRestore();
    if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');
  }};
  try{screenState(perform);expect(unsubscribe).toHaveBeenCalledTimes(1);}finally{unsubscribe.mockRestore();}
});

test('El selector solo selecciona el texto si aún tiene el foco al pintar', () => {
  const state = screenState(() => useSelectorCuenta({ accounts, value: '', onChange: noop }));
  const [input] = controls(SelectorCuenta(state), Input);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const frames: FrameRequestCallback[] = [];
  let selections = 0;
  const ownerDocument = { activeElement: {} };
  const target = { ownerDocument, select: () => { selections++; } };
  try {
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true, value: (callback: FrameRequestCallback) => frames.push(callback),
    });
    for (const keepFocus of [false, true]) {
      ownerDocument.activeElement = target;
      Reflect.apply(input!.onFocus!, null, [{ currentTarget: target }]);
      if (!keepFocus) ownerDocument.activeElement = {};
      frames.shift()!(0);
      expect(selections).toBe(keepFocus ? 1 : 0);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'requestAnimationFrame', original);
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});

test('El selector respeta las flechas, Enter, Tab, Escape y el filtro por nombre',()=>{
  const picked:string[]=[];
  const use=()=>useSelectorCuenta({accounts,value:'',onChange:id=>picked.push(id)});
  const press=(key:string)=>(state:ReturnType<typeof use>)=>{
    Reflect.apply(state.handleKeyDown,null,[{key,preventDefault:noop,stopPropagation:noop}]);
  };
  const history=exercise(use,[press('F2'),press('ArrowDown'),press('Enter'),press('ArrowDown'),
    press('End'),press('ArrowUp'),press('Home'),press('Tab'),press('Enter'),press('Escape'),state=>{
      const [input]=controls(SelectorCuenta(state),Input);
      Reflect.apply(input!.onClick!,null,[]);
      Reflect.apply(input!.onChange!,null,[{target:{value:'destino'}}]);
    }]);
  expect(picked).toEqual([ledger.account.id,'padre']);
  expect(history[10]!.effectiveOpen).toBe(false);
  expect(history.at(-1)?.filteredAccounts.map(a=>a.id)).toEqual(['destino']);
  expect(render(<SelectorCuenta {...history.at(-1)!}/>)).toContain('aria-expanded="true"');
});
