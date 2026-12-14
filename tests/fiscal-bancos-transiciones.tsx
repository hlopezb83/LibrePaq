import * as React from 'react';
import { spyOn,expect } from 'bun:test';
import { render } from './fiscal-bancos-render';
import { fiscalClient } from './fiscal-bancos-escenarios';

// El render de servidor omite los efectos. Simulamos sólo los cambios de contexto
// indicados por la prueba. React procesa el estado y los actualizadores funcionales.
export function exercise<T>(hook:()=>T,steps:Array<(state:T)=>void>,client=fiscalClient(),
  onMount?:(deps:React.DependencyList)=>boolean) {
  const snapshots:T[]=[];
  function Subject() {
    const [index,next]=React.useState(0);
    const effects:React.EffectCallback[]=[];
    function run() {
      if(index!==0 || !onMount) return hook();
      const effect=spyOn(React,'useEffect').mockImplementation((fn,deps)=>{
        if(deps && onMount(deps))effects.push(fn);
      });
      try { return hook(); } finally { effect.mockRestore(); }
    }
    const state=run();
    snapshots.push(state);
    for(const effect of effects)effect();
    const callback=steps[index];
    if(callback){
      callback(state);
      next(index+1);
    }
    return null;
  }
  render(<Subject/>,false,client);
  expect(snapshots.length).toBe(steps.length+1);
  return snapshots;
}
