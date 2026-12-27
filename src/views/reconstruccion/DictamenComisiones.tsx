import {useLayoutEffect,useRef,useState} from 'react';
import {Button} from '../../components/ui/Button';
import {formatAmount} from '../../shared/rebuild-comparison';
import type {MatchScope,MatchStep} from '../../lib/rebuild-fee-match';
import {amounts,hasBothRates,splitCredit,loadVat,sendVat,vatSteps,type VatChoice,type VatState,type Treatment} from '../../lib/rebuild-fee-vat';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const actions={prepare:'Enviar dictamen',approve:'Aprobar dictamen',reject:'Devolver dictamen'};
const labels={credit:'Acreditable',expense:'No acreditable',partial:'Parcialmente acreditable',zero:'Sin IVA trasladado'};
type Props={x:VatState;send:(action:MatchStep,reason:string,verified:boolean,choice?:VatChoice)=>void};
function Resumen({d}:{d:VatState['decisions'][number]['detail']}){
  return <div className="rounded bg-slate-50 p-2">
    <p>{d.doc.day} · {d.doc.name} · {d.doc.issuer} · {d.doc.uuid}</p>
    <p>{d.reverse?'Reversión · ':''}{labels[d.treatment]} · IVA del XML {d.doc.vat} MXN</p>
    <p>IVA acreditable {d.credit} MXN · IVA no acreditable {d.expense} MXN</p>
    {d.credit8 && d.credit16 && <p>Acreditable al 8 % · {d.credit8} MXN de {d.vat8} MXN · al 16 % · {d.credit16} MXN de {d.vat16} MXN</p>}
    <details><summary>Comprobación y acuses de cotejo</summary>
      <p>Consulta de vigencia utilizada · {d.checkedAt}</p>{d.links.map(l=><p key={l}>{l}</p>)}
    </details>
  </div>;
}
export function MesaDictamen({x,send}:Props){
  const [id,select]=useState(''),[t,choose]=useState<Treatment|''>(''),[partial,amount]=useState('');
  const [partial8,amount8]=useState('');
  const [reason,note]=useState(''),[verified,check]=useState(false),[confirm,ask]=useState<MatchStep>();
  const [reverse,remove]=useState('');
  const steps=vatSteps(x),prep=steps.includes('prepare'),pending=x.pending;
  const options=x.options.filter(o=>!x.decisions.some(d=>d.detail.doc.id===o.doc.id));
  const selected=options.find(o=>o.doc.id===id && o.complete && o.fresh && o.intact);
  const credit=t==='partial'?partial:undefined;
  const parts=selected && t?amounts(t,selected.doc.vat,credit):undefined;
  const credit8=selected && hasBothRates(selected) && t==='partial'?partial8:undefined;
  const split=selected && parts?splitCredit(selected,parts.credit,credit8):undefined;
  const choice:VatChoice|undefined=reverse?{reverse}:selected&&split&&t?{invoice:id,treatment:t,credit,...(credit8?{credit8}:{})}:undefined;
  const undo=!!(reverse||pending?.detail.reverse);
  function reset(){check(false);note('');ask(undefined);choose('');amount('');amount8('');select('');remove('');}
  return <div className="space-y-2">
    {x.blocked && <p role="alert">Revisa el diario, el periodo y los cotejos pendientes antes de continuar.</p>}
    {!x.options.length && !x.decisions.length && <p>Primero completa el cotejo del CFDI con los cargos del banco.</p>}
    <fieldset disabled={!!confirm} className="min-w-0 space-y-2">
      {x.decisions.map(d=><div className="space-y-1" key={d.packet}>
        <p className="font-semibold">Dictamen aprobado · {d.packet}</p>
        {!d.valid && <p role="alert">Dictamen en revisión. Confirma la vigencia del XML, el emisor y los soportes. La póliza permanece registrada.</p>}
        <Resumen d={d.detail}/>
        {prep && <Button onClick={()=>{reset();remove(d.packet===reverse?'':d.packet);}}>
          {reverse===d.packet?'Cancelar reversión':'Revertir dictamen'}</Button>}
      </div>)}
      {pending && <div><p className="font-semibold">Dictamen pendiente de autorización</p>
        <Resumen d={pending.detail}/><p>{pending.reason}</p>
        {pending.stale && <p role="alert">La propuesta venció o cambió la evidencia. Devuélvela para revisarla.</p>}
      </div>}
      {options.map(o=><div className="rounded border p-2" key={o.doc.id}>
        <p>{o.doc.day} · {o.doc.name} · {o.doc.issuer} · {o.doc.uuid}</p>
        <p>Base {o.doc.base} MXN · IVA {o.doc.vat} MXN</p>
        {o.intact && o.vat8 && o.vat16 && <p>IVA al 8 % · {o.vat8} MXN · IVA al 16 % · {o.vat16} MXN</p>}
        {o.mixedComplete && <p>El cotejo incluye los servicios del CFDI mixto.</p>}
        {o.doc.items.some(i=>i.other) && !o.mixedComplete?<p>CFDI mixto. El contador debe resolver los demás servicios antes de dictaminar el IVA.</p>:
          !o.complete && <p>Faltan comisiones por asignar a los conceptos del CFDI.</p>}
        {!o.intact && <p>Revisa la autorización del emisor, las tasas de las comisiones y el comprobante.</p>}
        {!o.fresh && <p>Falta una consulta de vigencia satisfactoria de las últimas 24 horas.</p>}
        {prep && o.complete && o.intact && o.fresh &&
          <label><input type="radio" name="vatInvoice" value={o.doc.id} checked={id===o.doc.id}
            onChange={()=>{reset();select(o.doc.id);}}/> Dictaminar este CFDI</label>}
      </div>)}
      {selected && <><label>Tratamiento del IVA
        <select name="vatTreatment" className={field + ' erp-select-standalone'} value={t} onChange={e=>{choose(e.target.value as Treatment);check(false);amount('');amount8('');}}>
          <option value="">Selecciona el tratamiento</option>
          {Object.entries(labels).filter(([k])=>(k==='zero')===(selected.doc.vat==='0.00')).map(([k,title])=>
            <option key={k} value={k}>{title}</option>)}
        </select></label>
        {t==='partial' && <label>IVA acreditable en MXN con dos decimales
          <input className={field} name="vatCredit" inputMode="decimal" value={partial}
            onChange={e=>{amount(e.target.value);check(false);}}/></label>}
        {credit8!==undefined && <label>Del total acreditable, ¿cuánto corresponde a la tasa del 8 %? Indica MXN con dos decimales.
          <input className={field} name="vatCredit8" inputMode="decimal" value={partial8}
            onChange={e=>{amount8(e.target.value);check(false);}}/></label>}
        {parts && credit8 && !split && <p role="alert">El acreditamiento de cada tasa debe quedar entre cero y su IVA documentado.</p>}
        {split && !!selected.vat8 && selected.vat8!=='0.00' && <p>Acreditable al 8 % · {formatAmount(split.credit8)} MXN en 118-01-008
          {hasBothRates(selected) && ' · al 16 % · '+formatAmount(split.credit16)+' MXN en 118-01-001'}</p>}
        {parts && split && <p>Del IVA pendiente, {formatAmount(parts.credit)} MXN pasarán a acreditable y {formatAmount(parts.expense)} MXN a no acreditable.</p>}
      </>}
      {steps.length>0 && (!prep || choice) && <>
        {undo && <p>La reversión devolverá el IVA a pendiente con una contrapartida. El cotejo seguirá vinculado.</p>}
        {(prep||steps.includes('approve')) && <label className="block">
          <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="vatVerified" type="checkbox" checked={verified} onChange={e=>check(e.target.checked)}/>{' '}
          {undo?'Verifiqué el dictamen original y el motivo de su reversión.':
            'Verifiqué el CFDI, el pago efectivo, el IVA desglosado, el destino del gasto y la proporción aplicable.'}</label>}
        <label>Fundamento y motivo del dictamen o de la devolución
          <textarea className={field} name="vatReason" value={reason} maxLength={400} placeholder="De 12 a 400 caracteres"
            onChange={e=>note(e.target.value)}/></label>
        {steps.map(s=><Button key={s} disabled={reason.trim().length<12||(!verified&&s!=='reject')}
          onClick={()=>ask(s)}>{actions[s]}</Button>)}
      </>}
    </fieldset>
    {confirm && <div className="space-y-2 rounded border p-2">
      <p>{actions[confirm]} · {x.year} · {pending?.detail.doc.uuid||selected?.doc.uuid||reverse}</p>
      <p>{confirm==='approve'?'La autorización reclasificará el IVA indicado en este libro. El banco conservará su saldo.':'Se conservará el acuse de tu decisión.'}</p>
      <Button onClick={()=>send(confirm,reason,verified,choice)}>Confirmar decisión</Button>
      <Button onClick={()=>ask(undefined)}>Volver al dictamen</Button>
    </div>}
    <details><summary>Historial de dictámenes de IVA · {x.history.length}</summary>
      {x.history.map(h=><div className="border-t p-2" key={h.request}>
        <p>{h.reverse?'Reversión · ':''}{h.step==='prepare'?'Propuesta':h.step==='approve'?'Aprobación':'Devolución'} · {h.at} · {h.uuid}</p>
        <p>{h.credit} MXN acreditable · {h.expense} MXN no acreditable · {h.reason}</p>
        <p>Responsable {h.actor} · Acuse {h.request} · Propuesta {h.packet}</p>
      </div>)}
    </details>
  </div>;
}

export function DictamenComisiones(scope:MatchScope & {onApproved?:()=>Promise<void>}){
  const [x,set]=useState<VatState>(),[receipt,ack]=useState(''),[error,fail]=useState('');
  const [busy,working]=useState(false),active=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  async function run(...cmd:Parameters<Props['send']>|[]){
    if(lock.current) return;
    lock.current=true;working(true);fail('');ack('');
    try{
      if(x && cmd.length){
        const a=await sendVat(x,...cmd);
        if(a.step==='approve') window.dispatchEvent(new CustomEvent('lp:exercise-activated',{
          detail:{company:scope.company,year:scope.year}
        }));
        if(!active.current) return;
        ack(a.request);
        if(a.step==='approve') await scope.onApproved?.();
        if(!active.current) return;
      }
      const data=await loadVat(scope);
      if(active.current)set(data);
    }catch(e){
      if(active.current){
        set(undefined);fail(e instanceof Error && e.message.startsWith('El diario está ocupado')?e.message:
          'Revisa el último acuse, la vigencia del XML, los auxiliares del libro y los permisos. Actualiza antes de reintentar.');
      }
    }finally{lock.current=false;if(active.current) working(false);}
  }
  return <section aria-label="Dictamen de IVA de comisiones" className="space-y-2 border-t pt-2">
    <h5 className="font-semibold">Dictamen de IVA de comisiones</h5>
    <p>Un contador distinto de quien prepara debe autorizar. Esta decisión queda en el diario del ensayo y no presenta declaraciones.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <Button onClick={()=>{set(undefined);void run();}}>{x?'Actualizar dictámenes':'Consultar dictámenes'}</Button>
      {busy && <p role="status">Consultando el dictamen…</p>}
      {receipt && <p role="status">Acuse de dictamen {receipt}</p>}
      {error && <p role="alert">{error}</p>}
      {x && <MesaDictamen key={x.revision+'/'+x.digest} x={x} send={(...args)=>void run(...args)}/>}
    </fieldset>
  </section>;
}
