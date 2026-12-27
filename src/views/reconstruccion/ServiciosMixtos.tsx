import {useLayoutEffect,useRef,useState} from 'react';
import {PagosServiciosMixtos,ResumenPagoEspecial} from './PagosServiciosMixtos';
import {Button} from '../../components/ui/Button';
import type {MatchScope,MatchStep} from '../../lib/rebuild-fee-match';
import {loadMixed,matchingCharge,matchingProof,mixedSteps,sendMixed,serviceKey,
  type MixedChoice,type MixedDetail,type MixedState} from '../../lib/rebuild-mixed-services';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const actions={prepare:'Enviar servicio',approve:'Aprobar servicio',reject:'Devolver servicio'};
type Props={x:MixedState;send:(step:MatchStep,reason:string,verified:boolean,choice?:MixedChoice)=>void};
function Resumen({detail:{item:i,bank:b,account:a,document:d,reverse,special}}:{detail:MixedDetail}){
  return <div className="rounded bg-slate-50 p-2">
    {reverse && <p className="font-semibold">Reversión del servicio · Acuse original {reverse}</p>}
    {special?<ResumenPagoEspecial group={special}/>:<>
    <p>{i.day} · {i.issuer} · {i.uuid} · Concepto {i.n} · {i.description}</p>
    <p>Gasto {i.base} MXN en {a.code} · {a.name} · IVA pendiente {i.vat} MXN ({i.vatRate} %)</p>
    <p>{b.opening?'Salida bancaria':'Reclasificación del pago por identificar'} · {b.amount} MXN · {b.label}</p></>}
    <p>Soporte del servicio · {d.label}</p>
    <details><summary>Referencia bancaria y evidencia</summary>
      <p>Renglón {b.line} · Documento {d.id} · {d.digest} · Autorización del emisor {i.issuerPacket}</p>
    </details>
  </div>;
}

export function MesaServicios({x,send}:Props){
  const [key,select]=useState(''),[line,pickLine]=useState(''),[expense,pickExpense]=useState(''),[document,pickDoc]=useState('');
  const [reason,note]=useState(''),[verified,check]=useState(false),[confirm,ask]=useState<MatchStep>();
  const [reverse,undo]=useState('');
  const steps=mixedSteps(x),prep=steps.includes('prepare'),pending=x.pending;
  const item=x.services.find(i=>serviceKey(i)===key);
  const charges=item?x.banks.filter(b=>matchingCharge(item,b)):[];
  const proofs=item?x.documents.filter(d=>matchingProof(item,d)):[];
  const bank=charges.find(b=>b.line===line),account=x.accounts.find(a=>a.id===expense),proof=proofs.find(d=>d.id===document);
  const correcting=!!(reverse||pending?.detail.reverse);
  const choice=reverse?{reverse}:item && bank && account && proof?{invoice:item.invoice,n:item.n,line,expense,document}:undefined;
  return <div className="space-y-2">
    {x.blocked && <p role="alert">Revisa el diario, el periodo y los cotejos pendientes antes de continuar.</p>}
    {!pending && !x.services.length && !x.active?.length && <p>No hay servicios disponibles. Primero coteja todas las comisiones del CFDI.</p>}
    <fieldset disabled={!!confirm} className="min-w-0 space-y-2">
      {x.active?.map(a=><div key={a.packet}>
        <p className="font-semibold">Servicio contabilizado · {a.packet}</p>
        <Resumen detail={a.detail}/>
        {!a.available?<p role="alert">Revisa el soporte y el renglón bancario antes de revertir el servicio.</p>:
          a.vatLocked?<p>Resuelve el dictamen pendiente o revierte el dictamen aprobado antes de corregir este servicio.</p>:
          prep && <Button onClick={()=>{
            undo(a.packet===reverse?'':a.packet);select('');pickLine('');pickExpense('');pickDoc('');check(false);note('');
          }}>{a.packet===reverse?'Cancelar reversión del servicio':'Revertir servicio'}</Button>}
      </div>)}
      {!reverse && !key && <PagosServiciosMixtos x={x} send={send}/>}
      {pending?<div><p className="font-semibold">Servicio pendiente de autorización</p>
        <Resumen detail={pending.detail}/><p>{pending.reason}</p>
        {pending.stale && <p role="alert">La propuesta venció o cambió la evidencia. Devuélvela para revisarla.</p>}
      </div>:!prep?x.services.map(i=><p key={serviceKey(i)}>{i.day} · {i.uuid} · {i.n} · {i.description} · Base {i.base} MXN · IVA {i.vat} MXN</p>):
        !reverse && x.services.length>0 && <label>Concepto del CFDI pendiente
          <select className={field + ' erp-select-standalone'} name="mixedItem" value={key} onChange={e=>{
            select(e.target.value);pickLine('');pickExpense('');pickDoc('');check(false);note('');
          }}>
            <option value="">Selecciona un servicio</option>
            {x.services.map(i=><option key={serviceKey(i)} value={serviceKey(i)}>{i.day} · {i.uuid} · {i.n} · {i.description} · Base {i.base} MXN · IVA {i.vat} MXN</option>)}
          </select></label>}
      {item && <>
        <label>Salida exacta de la misma cuenta y mes
          <select className={field + ' erp-select-standalone'} name="mixedLine" value={line} onChange={e=>{pickLine(e.target.value);check(false);}}>
            <option value="">Selecciona un cargo</option>
            {charges.map(b=><option key={b.line} value={b.line}>{b.label} · {b.line}</option>)}
          </select></label>
        {!charges.length && <p>Falta un egreso disponible en MXN por la base y el IVA de este servicio. Revisa el estado de cuenta. Para agrupar cargos o aplicar USD, vuelve a «Selecciona un servicio».</p>}
        <label>Auxiliar de gasto
          <select className={field + ' erp-select-standalone'} name="mixedExpense" value={expense} onChange={e=>{pickExpense(e.target.value);check(false);}}>
            <option value="">Selecciona la cuenta del servicio</option>
            {x.accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select></label>
        {!x.accounts.length && <p>Falta un auxiliar de gasto en MXN en el catálogo del libro.</p>}
        <label>Soporte del servicio
          <select className={field + ' erp-select-standalone'} name="mixedProof" value={document} onChange={e=>{pickDoc(e.target.value);check(false);}}>
            <option value="">Selecciona un documento del mes</option>
            {proofs.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select></label>
        {!proofs.length && <p>Agrega un soporte independiente del servicio al expediente fiscal de este mes.</p>}
        {bank && account && proof && <Resumen detail={{item,bank,account,document:proof}}/>}
      </>}
      {steps.length>0 && (!prep || choice) && <>
        {correcting && <p>Se conservará la póliza original. La contrapartida restaurará los saldos y liberará el concepto, el cargo y el soporte para corregirlos.</p>}
        {(prep||steps.includes('approve')) && <label className="block">
          <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="mixedVerified" type="checkbox" checked={verified} onChange={e=>check(e.target.checked)}/>{' '}
          {correcting?'Verifiqué la póliza original, el motivo de corrección y el efecto de la reversión.':
            'Verifiqué el servicio recibido, su soporte, el egreso y el destino contable del gasto.'}</label>}
        <label>Motivo de la aplicación o devolución
          <textarea className={field} name="mixedReason" value={reason} maxLength={400} placeholder="De 12 a 400 caracteres"
            onChange={e=>note(e.target.value)}/></label>
        {steps.map(s=><Button key={s} disabled={reason.trim().length<12||(!verified&&s!=='reject')}
          onClick={()=>ask(s)}>{correcting && s!=='reject'?(s==='prepare'?'Enviar reversión del servicio':'Aprobar reversión del servicio'):actions[s]}</Button>)}
      </>}
    </fieldset>
    {confirm && <div className="space-y-2 rounded border p-2">
      <p>{actions[confirm]} · {x.year} · {pending?.detail.item.uuid||item?.uuid||reverse}</p>
      <p>{confirm==='approve'?correcting?'Se registrará la contrapartida de este servicio en el libro de ensayo.':'Se registrará el servicio en el libro de ensayo. El IVA quedará pendiente de dictamen.':'Se conservará el acuse de tu decisión.'}</p>
      <Button onClick={()=>send(confirm,reason,verified,choice)}>Confirmar servicio</Button>
      <Button onClick={()=>ask(undefined)}>Volver al servicio</Button>
    </div>}
    <details><summary>Historial de servicios · {x.history.length}</summary>
      {x.history.map(h=><div className="border-t p-2" key={h.request}>
        <p>{h.step==='prepare'?'Propuesta':h.step==='approve'?'Aprobación':'Devolución'} · {h.at} · {h.reason}</p>
        <Resumen detail={h.detail}/>
        <p>Responsable {h.actor} · Acuse {h.request} · Propuesta {h.packet}</p>
      </div>)}
    </details>
  </div>;
}

export function ServiciosMixtos(scope:MatchScope & {onApproved?:()=>Promise<void>}){
  const [x,set]=useState<MixedState>(),[receipt,ack]=useState(''),[error,fail]=useState('');
  const [busy,working]=useState(false),active=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  async function run(...cmd:Parameters<Props['send']>|[]){
    if(lock.current) return;
    lock.current=true;working(true);fail('');ack('');
    try{
      if(x && cmd.length){
        const a=await sendMixed(x,...cmd);
        if(a.step==='approve') window.dispatchEvent(new CustomEvent('lp:exercise-activated',{
          detail:{company:scope.company,year:scope.year}
        }));
        if(!active.current) return;
        ack(a.request);
        if(a.step==='approve') await scope.onApproved?.();
        if(!active.current) return;
      }
      const data=await loadMixed(scope);
      if(active.current)set(data);
    }catch(e){
      if(active.current){
        set(undefined);fail(e instanceof Error && e.message.startsWith('El diario está ocupado')?e.message:
          'Revisa el último acuse, la vigencia del XML, los auxiliares del libro y los permisos. Actualiza antes de reintentar.');
      }
    }finally{lock.current=false;if(active.current) working(false);}
  }
  return <section aria-label="Otros servicios del CFDI bancario" className="space-y-2 border-t pt-2">
    <h5 className="font-semibold">Otros servicios del CFDI bancario</h5>
    <p>Asigna los servicios a sus auxiliares y a los egresos comprobados. Otra persona debe autorizarlo. El IVA se dictamina al completar el CFDI.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <Button onClick={()=>{set(undefined);void run();}}>{x?'Actualizar servicios':'Consultar servicios'}</Button>
      {busy && <p role="status">Consultando los servicios…</p>}
      {receipt && <p role="status">Acuse de servicio {receipt}</p>}
      {error && <p role="alert">{error}</p>}
      {x && <MesaServicios key={x.revision+'/'+x.digest} x={x} send={(...args)=>void run(...args)}/>}
    </fieldset>
  </section>;
}
