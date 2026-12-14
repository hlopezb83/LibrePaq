import {test,expect,spyOn} from 'bun:test';
import * as React from 'react';
import * as Floating from '@floating-ui/react';
import {accounts} from './catalogo-escenarios';
import {screenState} from './fiscal-bancos-render';
import {useListaDeCuentas} from '../src/components/account-picker/useListaDeCuentas';

test('El selector respeta el espacio de la ventana y cierra al pulsar fuera del control',()=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'document');
  const originalWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const target=new EventTarget();
  const mount:React.EffectCallback[]=[];
  const actions:unknown[]=[];
  const list={style:{}};
  const popup={style:{}};
  const size=spyOn(Floating,'size');
  try{
    screenState(()=>{
      const effects=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
        if(deps?.[0]===true && deps.length===2){
          mount.push(fn);
        }
      });
      try{
        return Reflect.apply(useListaDeCuentas,null,[false,true,(open:boolean)=>actions.push(open),
          {current:list},accounts,0,{current:{contains:()=>false}},
          (q:string)=>actions.push(q),(typing:boolean)=>actions.push(typing)]);
      }finally{effects.mockRestore();}
    });
    // El DOM simulado solo se instala durante los efectos del selector, nunca durante el render.
    Object.defineProperty(globalThis,'document',{configurable:true,value:target});
    const releases=mount.map(fn=>fn());
    target.dispatchEvent(new Event('mousedown'));
    expect(actions).toEqual([false,'',false]);
    const options=size.mock.calls.at(-1)?.[0];
    if(!options || typeof options!=='object'|| !options.apply)throw Error('No configuró tamaño');
    Object.defineProperty(globalThis,'window',{configurable:true,value:{innerWidth:960}});
    Reflect.apply(options.apply,null,[{rects:{reference:{width:280}},availableHeight:228,elements:{floating:popup}}]);
    expect(popup.style).toMatchObject({width:'320px'});
    expect(list.style).toMatchObject({maxHeight:'180px'});
    Object.defineProperty(globalThis,'window',{configurable:true,value:{innerWidth:352}});
    Reflect.apply(options.apply,null,[{rects:{reference:{width:500}},availableHeight:500,elements:{floating:popup}}]);
    expect(popup.style).toMatchObject({width:'320px'});
    expect(list.style).toMatchObject({maxHeight:'240px'});
    for(const release of releases)if(release)release();
    target.dispatchEvent(new Event('mousedown'));
    expect(actions).toHaveLength(3);
  }finally{
    size.mockRestore();
    if(originalWindow)Object.defineProperty(globalThis,'window',originalWindow);else Reflect.deleteProperty(globalThis,'window');
    if(old)Object.defineProperty(globalThis,'document',old);else Reflect.deleteProperty(globalThis,'document');
  }
});
