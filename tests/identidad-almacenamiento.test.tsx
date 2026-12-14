import {expect,spyOn,test} from 'bun:test';
import {useSeleccionEmpresa} from '../src/context/useSeleccionEmpresa';
import {useAuth,GUEST_DEMO_KEY,GUEST_DEMO_USER} from '../src/context/AuthContext';
import {useSesionVerificada} from '../src/context/useSesionVerificada';
import * as cloud from '../src/lib/cloud-auth';
import * as guest from '../src/lib/sandbox/guest-demo-mode';
import * as demoStore from '../src/lib/sandbox/guest-demo-store';
import * as support from '../src/lib/support-impersonation';
import * as api from '../src/lib/api/api-helpers';
import {exercise} from './fiscal-bancos-transiciones';
import {CompanyProvider,useOptionalCompany} from '../src/context/CompanyContext';
import {loadStoredViewedPeriods,saveStoredViewedPeriods} from '../src/context/companyPeriodStorage';
import {render} from './fiscal-bancos-render';
import {company,fiscalClient} from './fiscal-bancos-escenarios';

const second={...company,id:'segunda',name:'Otra empresa de prueba'};

function withStorage<T>(mode:'ausente'|'bloqueado'|'error'|'normal',search:string,run:()=>T){
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const store=new Map([['librepaq_company_id_demo',company.id]]);
  const fail=()=>{throw new Error('SecurityError');};
  const testStorage=mode==='error'?{getItem:fail,setItem:fail,removeItem:fail}:{
    getItem:(key:string)=>store.get(key)??null,
    setItem:(key:string,v:string)=>store.set(key,v),
    removeItem:(key:string)=>store.delete(key),
  };
  const local=mode==='bloqueado'?{configurable:true,get:fail}:{configurable:true,value:testStorage};
  const browser={location:{search}};
  Object.defineProperty(browser,'localStorage',local);
  try{
    if(mode==='ausente'){
      Reflect.deleteProperty(globalThis,'window');
      Reflect.deleteProperty(globalThis,'localStorage');
    }else{
      Object.defineProperty(globalThis,'window',{configurable:true,value:browser});
      Object.defineProperty(globalThis,'localStorage',local);
    }
    return run();
  }finally{
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else Reflect.deleteProperty(globalThis,'localStorage');
  }
}

function context(search=''){
  const q=fiscalClient();
  q.setQueryData(['companies','demo'],[company,second]);
  const states:NonNullable<ReturnType<typeof useOptionalCompany>>[]=[];
  function Probe(){
    const current=useOptionalCompany();
    if(!current)throw Error('Falta contexto');
    states.push(current);
    return null;
  }
  render(<CompanyProvider><Probe/></CompanyProvider>,false,q,'/'+search);
  return states[0]!;
}

test('Sin navegador la selección del despacho admite render en servidor',()=>{
  withStorage('ausente','',()=>expect(context().companies).toHaveLength(2));
});
test('La URL tiene prioridad sobre la última empresa guardada',()=>{
  for(const key of ['company','companyId']){
    const route='?'+key+'=segunda';
    withStorage('normal',route,()=>expect(context(route).activeCompanyId).toBe('segunda'));
  }
});
for(const mode of ['bloqueado','error'] as const){
  test('El almacenamiento '+mode+' no impide usar la empresa solicitada ni cambiarla',()=>{
    const route='?companyId=segunda';
    withStorage(mode,route,()=>{
      const state=context(route);
      expect(state.activeCompanyId).toBe('segunda');
      expect(()=>state.setActiveCompanyId(company.id)).not.toThrow();
      expect(()=>saveStoredViewedPeriods('demo',{})).not.toThrow();
      expect(loadStoredViewedPeriods('demo')).toEqual({});
    });
    withStorage(mode,'',()=>expect(context().companies).toHaveLength(2));
  });
}
test('Una URL de otra empresa no activa la primera disponible por accidente',()=>{
  const route='?companyId=ajena';
  withStorage('normal',route,()=>{
    const state=context(route);
    expect(state.activeCompany).toBeNull();
    expect(state.activeCompanyId).toBe('');
  });
});

test('Conserva la selección explícita y solo recupera la primera empresa si no hay una URL de empresa',()=>{
  const key='librepaq_company_id_demo';
  for(const route of ['', '?companyId=segunda']){
    withStorage('normal',route,()=>{
      const client=fiscalClient();
      client.setQueryData(['companies','demo'],[second]);
      const history=exercise(useSeleccionEmpresa,[()=>{}],client,deps=>deps[0]===key||deps.includes(key));
      expect(history.at(-1)?.activeCompanyId).toBe(second.id);
      expect(localStorage.getItem(key)).toBe(second.id);
    });
  }
  withStorage('normal','?companyId=ajena',()=>{
    const client=fiscalClient();
    client.setQueryData(['companies','demo'],[company,second]);
    exercise(useSeleccionEmpresa,[()=>{}],client,deps=>deps.includes(key));
    expect(localStorage.getItem(key)).toBe(company.id);
  });
  withStorage('normal','',()=>{
    const client=fiscalClient();
    client.setQueryData(['companies','demo'],[]);
    const history=exercise(useSeleccionEmpresa,[()=>{}],client,deps=>deps.includes(key));
    expect(history.at(-1)?.activeCompanyId).toBe('');
    expect(localStorage.getItem(key)).toBeNull();
  });
});

test('El modo invitado restaura la demo sin acceso administrativo y puede cerrar con almacenamiento bloqueado',async()=>{
  const offline=spyOn(cloud,'isCloudAuthClientAvailable').mockReturnValue(false);
  const initial=spyOn(cloud,'getCloudAuthSession').mockResolvedValue(null);
  const sub=spyOn(cloud,'subscribeCloudAuthStateChange').mockReturnValue({unsubscribe:()=>{}});
  const clear=spyOn(cloud,'clearCloudFielClientState').mockImplementation(()=>{});
  const signOut=spyOn(cloud,'signOutCloudSession').mockResolvedValue(undefined);
  const reset=spyOn(demoStore,'resetGuestDemoState').mockImplementation(()=>{});
  const guestMode=spyOn(guest,'setGuestDemoMode').mockImplementation(()=>{});
  const setApi=spyOn(api,'setApiAuthUser').mockImplementation(()=>{});
  const allowed=spyOn(support,'setSupportActorAllowed').mockImplementation(()=>{});
  const end=spyOn(support,'endSupportSession').mockImplementation(()=>{});
  try{
    withStorage('normal','',()=>{
      localStorage.setItem(GUEST_DEMO_KEY,'true');
      const client=fiscalClient();
      const states=exercise(useSesionVerificada,[()=>{}],client,deps=>deps[0]===client);
      expect(states.at(-1)?.user?.id).toBe(GUEST_DEMO_USER.id);
      expect(states.at(-1)?.platformRole).toBe('NONE');
      expect(states.at(-1)?.loading).toBe(false);
      expect(allowed).toHaveBeenCalledWith(false);
    });
    offline.mockReturnValue(true);
    withStorage('normal','',()=>{
      const client=fiscalClient();
      const history=exercise(useSesionVerificada,[
        ()=>{
          sub.mock.calls[0]![0]('SIGNED_IN',{user:GUEST_DEMO_USER,access_token:'',
            refresh_token:'',expires_in:3600,token_type:'bearer'});
        },
        state=>{
          expect(state.user?.id).toBe(GUEST_DEMO_USER.id);
          expect(state.platformRole).toBe('NONE');
          sub.mock.calls[0]![0]('SIGNED_OUT',null);
        },
      ],client,deps=>deps[0]===client);
      expect(history.at(-1)?.user).toBeNull();
      expect(history.at(-1)?.session).toBeNull();
      expect(history.at(-1)?.activeUserIdRef.current).toBeNull();
    });
    const [state]=exercise(useAuth,[]);
    await withStorage('bloqueado','',()=>state!.startGuestDemo());
    expect(reset).toHaveBeenCalledTimes(1);
    expect(setApi).toHaveBeenLastCalledWith(GUEST_DEMO_USER);
    const result=await withStorage('bloqueado','',()=>state!.signOut());
    expect(result.error).toBeNull();
    expect(setApi).toHaveBeenLastCalledWith(null);
    expect(signOut).toHaveBeenCalledWith({onlyIfSessionExists:true});
  }finally{
    for(const spy of [offline,initial,sub,clear,signOut,reset,guestMode,setApi,allowed,end])spy.mockRestore();
  }
});
