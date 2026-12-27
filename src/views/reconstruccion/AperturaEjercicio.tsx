import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NominalApertura } from './ValuacionBancos';
import { Movimientos } from './MovimientosApertura';
import { ServicioEnDiario } from './ServicioEnDiario';
import { ChangedDiary } from '../../lib/rebuild-approval';
import { Button } from '../../components/ui/Button';
import { useOptionalAuth } from '../../context/AuthContext';
import { useOptionalCompany } from '../../context/CompanyContext';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-constants';
import { canReadExerciseReports } from '../../lib/rebuild-year';
import { loadNext, nextAccess, sendNext, type NextAccess, type NextCommand, type NextDiary } from '../../lib/rebuild-next';
import { presentMoney } from '../../shared/rebuild-comparison';
import { Celda, TablaEjercicio } from './TablaEjercicio';
import { CarteraApertura } from './AplicacionCartera';
import { ConciliacionComisiones } from './ConciliacionComisiones';

import { Accion, entryLabel, kindText } from './OperacionApertura';

type Props={companyId:string;year:number;period:number;children:ReactNode};
const labels={prepare:'Propuesta',review:'Revisión',approve:'Autorización',reject:'Devolución'};

export function DiarioApertura({x,send,onApproved}:{x:NextDiary;send:(cmd:NextCommand)=>void;onApproved?:()=>Promise<void>}) {
  const p=x.pending;
  const [showHistory,setShowHistory]=useState(false);
  const proposals=new Map(x.history.filter(h=>h.step==='prepare').map(h=>[h.request,h.detail]));
  return <div className="space-y-3">
    <p className="wrap-anywhere">Libro {x.book} · Revisión {x.revision}. Los saldos están expresados en MXN.
      El nominal de cada ajuste en dólares se conserva con su tipo de cambio.</p>
    <TablaEjercicio showCount title={'Apertura y saldos de '+x.year} rows={x.accounts}
      columns={['Cuenta','Moneda','Apertura MXN','Saldo actual MXN']} row={a=>
      <tr key={a.id}><th scope="row">{a.code} · {a.name}</th><Celda label="Moneda">{a.currency}</Celda>
        <Celda label="Apertura MXN">{presentMoney(a.opening)}</Celda>
        <Celda label="Saldo actual MXN">{presentMoney(a.balance)}</Celda></tr>}/>
    {x.closed && <p role="status">Ejercicio cerrado. Para consultar la apertura de {x.year+1}, cambia de ejercicio y confirma tu acceso.</p>}
    <NominalApertura x={x}/>
    <CarteraApertura x={x}/>
    {!x.closed && x.enabled && <ConciliacionComisiones key={x.revision} company={x.company} year={x.year} book={x.book} onApproved={onApproved}/>}
    {x.closed && (x.closedReview || x.feesPending) && <p role="alert">El ejercicio permanece cerrado. Revisa la vigencia actual del XML, el dictamen y los soportes bancarios con el titular del despacho.</p>}
    {!x.closed && x.feesPending && <p role="status">Hay comisiones bancarias registradas con revisión fiscal pendiente. Verifica su desglose antes del cierre.</p>}
    {x.closeBlocked && <div role="alert" className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      <p className="font-medium">Cierre detenido</p>
      {x.closeReasons?.length?<ul className="list-disc pl-5">{x.closeReasons.map(reason=><li key={reason}>{reason}</li>)}</ul>:
        <p>Revisa los avisos del diario y solicita al responsable del despacho la revisión de los comprobantes, la cartera y los bancos.</p>}
    </div>}
    {x.alerts.map(a=><p key={a} role="alert">{a}</p>)}
    {p && <div className="space-y-1 border-l-4 border-indigo-300 pl-3">
      <h4 className="font-semibold">{p.kind==='entry'?entryLabel(p.detail):kindText.close} · {p.step==='review'?'Pendiente del titular':'Pendiente de revisión'}</h4>
      <p className="wrap-anywhere">{p.reason}</p>
      <p>Soporte · {x.documents.find(d=>d.id===p.document)?.label??'Comprueba el expediente'}</p>
      <Movimientos x={x} d={p.detail}/>
    </div>}
    <Accion key={String(x.satOnly)} x={x} send={send}/>
    <details className="wrap-anywhere" onToggle={e=>setShowHistory(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">Bitácora de {x.year} · {x.history.length}</summary>
      {showHistory && x.history.map(h=><div key={h.request} className="space-y-1 border-t py-2">
        <p>Revisión {h.revision} · {labels[h.step]} · {h.kind==='close'?kindText.close:
          h.mixedService?'Servicio de CFDI mixto':entryLabel(proposals.get(h.packet))} · {h.at.slice(0,10)}</p>
        <p>{h.reason}</p>
        {h.mixedService && <ServicioEnDiario service={h.mixedService}/>}
        <p className="text-xs">Solicitud {h.packet} · Acuse {h.request} · Usuario {h.actor} · Soporte {h.document}</p>
        {h.detail && <Movimientos x={x} d={h.detail}/>}
      </div>)}
    </details>
  </div>;
}

export function AperturaEjercicio(props:Props) {
  const auth=useOptionalAuth(),s=useOptionalCompany();
  const company=s?.activeCompany;
  if(!canReadExerciseReports()) return props.children;
  if(!auth?.user || auth.loading || auth.isSuspended || auth.hasAdminAccess || auth.isGuest ||
    (auth.session && auth.session.user.id!==auth.user.id) || !s || s.actorId!==auth.user.id ||
    s.isRoleResolving || s.isLoading || s.isUpdatingPeriod || s.isReadOnlyClient || s.isReadOnlySupportMode ||
    !['AUXILIAR','CONTADOR','SOCIO','OWNER'].includes(s.effectiveCompanyRole??'') ||
    !company || isSandboxDemoCompany(company) || s.activeCompanyId!==props.companyId || company.id!==props.companyId ||
    company.currentYear!==props.year || !Number.isInteger(props.year) || company.currentPeriod!==props.period ||
    !Number.isInteger(props.period) || props.period<1 || props.period>13) return null;
  return <Acceso key={[s.actorId,s.effectiveCompanyRole,auth.platformRole,props.companyId,props.year,props.period].join('/')} {...props}/>;
}

function Acceso({companyId,year,children}:Props) {
  const [access,setAccess]=useState<NextAccess|null>();
  const [data,setData]=useState<NextDiary>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [ack,setAck]=useState('');
  const active=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  useEffect(()=>{
    let ignore=false;
    void nextAccess(companyId,year).then(a=>{if(!ignore)setAccess(a);}).catch(()=>{
      if(!ignore)setError('No se pudo verificar el acceso. Vuelve a abrir el expediente.');
    });
    return ()=>{ignore=true;};
  },[companyId,year]);
  if(access===null) return children;
  if(!access) return error?<p role="alert">{error}</p>:null;
  async function run(cmd?:NextCommand) {
    if(!active.current || lock.current || !access) return;
    lock.current=true;setBusy(true);setError('');setAck('');
    try {
      if(cmd && data) {
        const r=await sendNext(access,data,cmd);
        if(r.step==='approve') for(const y of r.nextBook?[year,year+1]:[year])
          window.dispatchEvent(new CustomEvent('lp:exercise-activated',{detail:{company:companyId,year:y}}));
        if(!active.current) return;
        setAck('Acuse de revisión '+r.revision+' · '+r.request);
      }
      const next=await loadNext(access);
      if(active.current)setData(next);
    } catch (e) {
      if(active.current){
        setData(undefined);
        setError(e instanceof ChangedDiary?e.message:'No se pudo verificar el diario. Actualiza y consulta la bitácora antes de volver a confirmar.');
      }
    } finally {
      lock.current=false;
      if(active.current)setBusy(false);
    }
  }
  return <section aria-label="Ejercicio abierto por traslado" aria-busy={busy}
    className="min-w-0 space-y-2 rounded-xl border bg-white p-4 text-sm print:hidden">
    <h3 className="font-semibold">Apertura y diario {year} · Simulación</h3>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button onClick={()=>void run()}>{data?'Actualizar diario':'Consultar apertura y diario'}</Button>
        {data && <Button onClick={()=>{setData(undefined);setAck('');}}>Ocultar diario</Button>}
      </div>
      {busy && <p role="status">Comprobando el libro del ejercicio…</p>}
      {error && <p role="alert">{error}</p>}
      {ack && <p role="status" className="wrap-anywhere">{ack}</p>}
      {data && <DiarioApertura key={[data.book,data.revision,data.digest,data.closeBlocked,...data.alerts,...data.documents.map(d=>d.id)].join('/')}
        x={data} send={cmd=>void run(cmd)} onApproved={()=>run()}/>}
    </fieldset>
  </section>;
}
