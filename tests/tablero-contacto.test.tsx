import {test,expect} from 'bun:test';
import {dashboardFixture,noop} from './tablero-escenarios';
import {render,screenState} from './fiscal-bancos-render';
import {captureAdAttributionOnLanding,getStoredAdAttribution} from '../src/lib/analytics';
import {useContactoSoporte} from '../src/components/WhatsAppSupportButton';
import {DashboardAddAutomationSection} from '../src/views/dashboard/DashboardAddAutomationSection';
import {getGuestDemoState} from '../src/lib/sandbox/guest-demo-store';
import {usePresentacion} from '../src/views/landing/LandingHeroSection';
import {AccionesDeInicio} from '../src/views/landing/AccionesDeInicio';

function withBrowser(check:(ctx:{location:{search:string},set:(raw:string)=>void,calls:string[][]})=>void){
  const location={search:'',pathname:'/landing'};
  let saved='';
  const calls:string[][]=[];
  const globals={window:{location,open:(...args:string[])=>calls.push(args)},
    localStorage:{getItem:()=>saved,setItem:(_key:string,value:string)=>{saved=value;}}};
  const undo=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
  try {
    for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,value});
    check({location,set:raw=>{saved=raw;},calls});
  }finally{
    for(const [key,old] of undo)if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key);
  }
}

test('Conserva el origen al volver de OAuth, distingue visitas orgánicas, campaña y anuncios',()=>{
  withBrowser(({location})=>{
    expect(captureAdAttributionOnLanding()?.source).toBe('organic_or_direct');
    location.search='?utm_medium=social&utm_source=red';
    expect(captureAdAttributionOnLanding()?.source).toBe('utm');
    location.search='?gclid=prueba&utm_campaign=junio';
    const ad=captureAdAttributionOnLanding();
    expect(ad?.source).toBe('google_ads');
    location.search='';
    expect(captureAdAttributionOnLanding()).toEqual(JSON.parse(JSON.stringify(ad)));
  });
});
test('El almacenamiento alterado no sustituye una atribución válida',()=>{
  withBrowser(({set})=>{
    const valid={source:'utm',capturedAt:new Date().toISOString()};
    for(const value of [false, [], {},{...valid,source:'falso'},{...valid,gclid:{}},{...valid,capturedAt:'fecha'}]){
      set(JSON.stringify(value));
      expect(getStoredAdAttribution()).toBeNull();
    }
    set('{');
    expect(getStoredAdAttribution()).toBeNull();
  });
});
test('La ayuda abre una sola ventana aislada y una sesión activa ofrece el despacho',()=>{
  const contact=screenState(()=>useContactoSoporte({phoneNumber:'+52 (000) 000-0000'}));
  withBrowser(({calls})=>{
    contact.handleOpenChat();
    expect(calls).toHaveLength(1);
    const [url,target,features]=calls[0]!;
    expect(url).toStartWith('https://wa.me/520000000000?text=');
    expect([target,features]).toEqual(['_blank','noopener,noreferrer']);
  });
  expect(render(<AccionesDeInicio {...screenState(()=>usePresentacion({onOpenAuth:noop,onOpenDemo:noop}))} hasRealSession/>)).toContain('Ir a Mi Despacho');
});

test('Solo se puede contabilizar el lote visible y con permisos',async()=>{
  await dashboardFixture();
  const pendingCfdis=getGuestDemoState().cfdis.slice(0,2);
  expect(pendingCfdis).toHaveLength(2);
  const props={pendingCfdis,onBatchAutoPoliza:noop,onSingleAutoPoliza:noop,isSinglePending:false,isBatchPending:false};
  const screen=(extra:Partial<typeof props>&{isPeriodLocked?:boolean;cfdisPendientesContabilizar?:number})=>
    render(<DashboardAddAutomationSection {...props} {...extra}/>);
  expect(screen({})).toContain('Contabilizar lote de 2');
  expect(screen({cfdisPendientesContabilizar:8})).toContain('Contabilizar lote visible (2 de 8 pendientes)');
  expect(screen({isBatchPending:true})).toContain('Procesando generación');
  expect(screen({isPeriodLocked:true})).not.toContain('Contabilizar lote');
});
