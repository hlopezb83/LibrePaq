import {Fragment,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Button} from '../../components/ui/Button';
import {useOptionalAuth} from '../../context/AuthContext';
import {useOptionalCompany} from '../../context/CompanyContext';
import {isSandboxDemoCompany} from '../../lib/sandbox-demo-constants';
import {canReadExerciseReports} from '../../lib/rebuild-year';
import {AccessConflict,accessNames,accessOptions,changeAccess,loadAccessView,openingGrant,type AccessChange,type AccessMode,
  type AccessScope,type AccessView} from '../../lib/rebuild-next-access';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
type Props={companyId:string;year:number;period:number;children:ReactNode};

export function MesaPermisos({x,send}:{x:AccessView;send:(c:AccessChange)=>void}){
  const [actor,pick]=useState(''),[mode,select]=useState<AccessMode|''>(''),[reason,note]=useState('');
  const [verified,check]=useState(false),[confirm,ask]=useState(false);
  const m=x.members.find(a=>a.actor===actor);
  const options=m?accessOptions(x,m):[];
  const valid=!!mode && options.includes(mode) && verified && reason.trim().length>=12;
  return <div className="space-y-2">
    <p>Libro {x.book} · {x.year} · {x.closed?'Cerrado, solo consulta':'Apertura vigente'}</p>
    <p>Habilita tu propia revisión como titular. Asigna la preparación y la revisión del cierre a personas distintas.
      Si falta alguien, autoriza su acceso al expediente de esta empresa en Equipo y Bitácora.</p>
    <ul className="space-y-1">{x.members.map(a=><li key={a.actor}>{a.label} · {accessNames[a.permission]}
      {!a.eligible && ' · Sin acreditación vigente'}</li>)}</ul>
    <fieldset disabled={confirm} className="min-w-0 space-y-2">
      <label>Persona del despacho
        <select name="accessActor" value={actor} className={field + ' erp-select-standalone'} onChange={e=>{
          pick(e.target.value);select('');note('');check(false);
        }}>
          <option value="">Selecciona a la persona</option>
          {x.members.map(a=><option key={a.actor} value={a.actor}>{a.label}</option>)}
        </select></label>
      {m && (!options.length?<p>El titular conserva el permiso de revisión de este ejercicio.</p>:<>
        <label>Nuevo permiso para {x.year}
          <select name="accessRole" value={mode} className={field + ' erp-select-standalone'} onChange={e=>{select(e.target.value as AccessMode|'');check(false);}}>
            <option value="">Selecciona el permiso</option>
            {options.map(a=><option key={a} value={a}>{a==='none'?'Retirar acceso':accessNames[a]}</option>)}
          </select></label>
        <label>Motivo del cambio
          <textarea name="accessReason" value={reason} maxLength={400} className={field} placeholder="De 12 a 400 caracteres"
            onChange={e=>note(e.target.value)}/></label>
        <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="accessVerified" type="checkbox" checked={verified} onChange={e=>check(e.target.checked)}/>{' '}
          Confirmé la persona, la empresa y el permiso para {x.year}.</label>
        <Button disabled={!valid} onClick={()=>ask(true)}>Revisar permiso</Button>
      </>)}
    </fieldset>
    {m && confirm && mode && valid && <div className="space-y-2 rounded border p-2">
      <p>{m.label} · {x.year} · {accessNames[m.permission]} → {accessNames[mode]}</p>
      <p>El cambio afecta solo a este ejercicio y quedará en la bitácora.</p>
      <Button variant={mode==='none'?'danger':'primary'} onClick={()=>send({actor,permission:mode,reason,verified})}>Confirmar permiso</Button>
      <Button onClick={()=>ask(false)}>Volver</Button>
    </div>}
    <details><summary>Bitácora de permisos · {x.history.length}</summary>
      {x.history.map(h=><div key={h.request} className="border-t py-2">
        <p>{h.at} · {h.label??h.actor} · {accessNames[h.previous]} → {accessNames[h.permission]}</p>
        <p>{h.expired?'Retiro automático':'Decisión del titular'} · {h.reason}</p>
        <p>Persona {h.actor} · Acuse {h.request}</p>
      </div>)}
    </details>
  </div>;
}

function Gestion({scope,children}:{scope:AccessScope;children:ReactNode}){
  const [x,set]=useState<AccessView|null>(),[busy,working]=useState(false),[error,fail]=useState('');
  const [receipt,ack]=useState(''),[session,reload]=useState(0);
  const [granted,permit]=useState<boolean|null>();
  const live=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const {company,year,owner}=scope;
  useEffect(()=>{
    let active=true;
    void openingGrant({company,year,owner}).then(value=>{if(active)permit(value);})
      .catch(()=>{if(active)fail('No se pudo consultar la apertura. Verifica la acreditación del despacho.');});
    return ()=>{active=false;};
  },[company,year,owner]);
  async function run(cmd?:AccessChange){
    if(lock.current || !live.current) return;
    lock.current=true;working(true);fail('');ack('');
    try{
      if(cmd && x){
        const a=await changeAccess(x,cmd);
        if(!live.current) return;
        ack(a.request);
        if(a.actor===scope.owner){
          permit(true);reload(n=>n+1);
          window.dispatchEvent(new CustomEvent('lp:exercise-activated',{detail:{company:scope.company,year:scope.year}}));
        }
      }
      const v=await loadAccessView(scope);
      if(live.current){set(v);permit(v?v.members.some(m=>m.owner && m.permission!=='none'):null);}
    }catch(e){
      if(live.current){set(undefined);fail(e instanceof AccessConflict?e.message:
        'Actualiza los permisos y revisa la bitácora. Comprueba la acreditación vigente del titular y del equipo.');}
    }finally{lock.current=false;if(live.current) working(false);}
  }
  return <>
    {granted!==null && (granted!==undefined || error) && <section className="min-w-0 space-y-2 rounded-xl border bg-white p-4 text-sm wrap-anywhere print:hidden"
      aria-label="Permisos de apertura" aria-busy={busy}>
      <h3 className="font-semibold">Permisos de apertura · {scope.year} · Simulación</h3>
      <p>El acceso al diario se autoriza por empresa y ejercicio. Cada año empieza sin permisos heredados.</p>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        <Button onClick={()=>void run()}>{x?'Actualizar permisos':'Administrar accesos de apertura'}</Button>
        {x && <Button onClick={()=>{set(undefined);ack('');}}>Ocultar permisos</Button>}
        {busy && <p role="status">Verificando la apertura y el equipo…</p>}
        {receipt && <p role="status">Acuse de permiso {receipt}</p>}
        {error && <p role="alert">{error}</p>}
        {x===null && <p>Este ejercicio no tiene una apertura habilitada por traslado.</p>}
        {x && <MesaPermisos key={x.revision+'/'+x.digest} x={x} send={c=>void run(c)}/>}
      </fieldset>
    </section>}
    {(granted===null || granted===true) && <Fragment key={session}>{children}</Fragment>}
  </>;
}

export function PermisosApertura({companyId,year,period,children}:Props){
  const auth=useOptionalAuth(),s=useOptionalCompany(),company=s?.activeCompany;
  if(!canReadExerciseReports() || !auth?.user || auth.loading || auth.isSuspended || auth.hasAdminAccess || auth.isGuest ||
    (auth.session && auth.session.user.id!==auth.user.id) || !s || s.actorId!==auth.user.id ||
    s.isRoleResolving || s.isLoading || s.isUpdatingPeriod || s.isReadOnlyClient || s.isReadOnlySupportMode ||
    !['SOCIO','CONTADOR','OWNER'].includes(s.effectiveCompanyRole??'') || !company || isSandboxDemoCompany(company) ||
    (company.userId?company.userId!==auth.user.id:s.effectiveCompanyRole!=='OWNER') ||
    s.activeCompanyId!==companyId || company.id!==companyId || company.currentYear!==year || !Number.isInteger(year) ||
    company.currentPeriod!==period || !Number.isInteger(period) || period<1 || period>13) return children;
  return <Gestion key={[auth.user.id,companyId,year,period,s.effectiveCompanyRole].join('/')}
    scope={{company:companyId,year,owner:auth.user.id}}>{children}</Gestion>;
}
