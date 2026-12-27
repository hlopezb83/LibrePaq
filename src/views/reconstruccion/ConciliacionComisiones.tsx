import { EmisoresComisiones } from './EmisoresComisiones';
import { ServiciosMixtos } from './ServiciosMixtos';
import { DictamenComisiones } from './DictamenComisiones';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { canAssign,issuerCovers,loadFees,matchSteps,sendMatch,totals,
  type MatchDetail,type MatchScope,type MatchStep,type MatchView } from '../../lib/rebuild-fee-match';
import { formatAmount,presentMoney } from '../../shared/rebuild-comparison';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const actions={prepare:'Enviar cotejo',approve:'Aprobar cotejo',reject:'Devolver'};
function Documento({invoice:d}:{invoice:MatchDetail['invoice']}) {
  return <div className="space-y-1">
    <p className="font-semibold">{d.name} · RFC {d.issuer}</p>
    <p>{d.day} · Folio {d.folio} · UUID {d.uuid}</p>
    <p>Base {presentMoney(d.base)} MXN · IVA {presentMoney(d.vat)} MXN</p>
    {d.items.some(i=>i.other) && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      <strong>CFDI mixto · Otros servicios</strong>
      <p>Vincula solo las comisiones. Consulta y registra los demás conceptos en «Otros servicios del CFDI bancario» antes de dictaminar el IVA.</p>
      {d.items.filter(i=>i.other).map(i=><p key={i.n}>Concepto {i.n} · {i.description} · Base {i.base} e IVA {i.vat} MXN</p>)}
    </div>}
  </div>;
}
function Cargo({fee:f}:{fee:MatchView['fees'][number]}) {
  return <div className="space-y-1">
    <p>{f.label}</p>
    <p>Comisión {presentMoney(f.amountMxn)} MXN · IVA {presentMoney(f.vatMxn)} MXN
      {f.currency==='USD' && ' · Original '+presentMoney(f.amount)+' USD + '+presentMoney(f.vat)+' USD de IVA'}</p>
    <details><summary className="cursor-pointer">Rastrear la comisión</summary>
      <p>Cuenta {f.bankId} · Línea {f.line}</p>{f.vatLine && <p>Renglón separado del IVA {f.vatLine}</p>}<p>Pago {f.packet} · Soporte {f.document}</p>
      <p className="font-mono text-[11px] text-slate-600">Huella {f.digest}</p>
    </details>
  </div>;
}
function Cotejo({data:d}:{data:MatchDetail}) {
  return <div className="space-y-2 rounded border p-2">
    <Documento invoice={d.invoice}/>
    {[...d.items].sort((a,b)=>a.n-b.n).map(({n,fee})=>{
      const c=d.invoice.items.find(i=>i.n===n);
      return <div key={fee.packet} className="border-t py-1">
        <p className="font-medium">Concepto {n} · {c?.description} · Base {c?.base} e IVA {c?.vat} MXN</p>
        <Cargo fee={fee}/>
      </div>;
    })}
  </div>;
}
type Props={x:MatchView;send:(step:MatchStep,reason:string,checked:boolean,cmd?:Parameters<typeof sendMatch>[4])=>void};
export function MesaComisiones({x,send}:Props){
  const [selected,select]=useState(''),[reason,note]=useState(''),[verified,verify]=useState(false);
  const [assign,setAssign]=useState<Record<string,number>>({});
  const [release,remove]=useState(''),[confirm,ask]=useState<MatchStep>();
  const steps=matchSteps(x),prep=steps.includes('prepare'),pending=x.pending;
  const d=x.invoices.find(i=>i.id===selected),previous=x.links.find(l=>l.packet===release);
  const used=new Set(x.links.flatMap(l=>l.detail.items.map(i=>i.fee.packet)));
  const free=x.fees.filter(f=>!used.has(f.packet));
  const eligible=free.filter(f=>f.valid && f.day.slice(0,7)===d?.day.slice(0,7));
  const items=Object.entries(assign).filter(([,n])=>n>0).map(([packet,n])=>({packet,n}));
  const ok=!!d && canAssign(x,d,items);
  const ready=reason.trim().length>=12 && reason.length<=400;
  const plan=previous?{release:previous.packet}:d && ok?{invoice:d.id,items}:undefined;
  const withdrawing=!!(pending?.detail.release||previous);
  function clear(){ setAssign({});note('');verify(false);ask(undefined); }
  return <div className="space-y-3">
    <p>{free.length===1?'1 comisión':free.length+' comisiones'} sin vincular · {x.invoices.length===1?'1 CFDI elegible':x.invoices.length+' CFDI elegibles'} · {x.links.length===1?'1 cotejo activo':x.links.length+' cotejos activos'}</p>
    {x.excluded>0 && <p role="status">{x.excluded===1?'Un comprobante requiere':x.excluded+' comprobantes requieren'} revisión en la Bóveda. Comprueba XML, vigencia,
      método de pago, impuestos y si ya existe una póliza.</p>}
    {!x.invoices.length && <p>Sin CFDI elegibles. Verifica en la Bóveda los comprobantes bancarios recibidos del ejercicio.</p>}
    <details><summary className="cursor-pointer">¿Por qué no aparece el CFDI del banco?</summary>
      <p>Busca el UUID en la Bóveda. Si falta el XML, un contador con permiso de escritura puede importarlo.
        El auxiliar puede preparar el cotejo una vez que el comprobante esté disponible.</p>
      <p>El piloto acepta CFDI 4.0 recibidos en MXN, vigentes, PUE con forma 03 y conceptos de comisión bancaria.
        En un CFDI mixto se separan los demás servicios. Revisa por separado los comprobantes con descuentos, retenciones o una póliza anterior.</p>
    </details>
    {!!x.watchPending.length && <p role="status">Falta confirmar la vigencia ante el SAT en las últimas 24 horas
      para {x.watchPending.length===1?'un CFDI':x.watchPending.length+' CFDI'}. El cotejo solo documenta la relación con la póliza.</p>}
    {x.blocked && <p role="alert">Cotejo detenido. Revisa las alertas, el periodo y las propuestas pendientes en el diario.</p>}
    {free.some(f=>!f.valid) && <p role="alert">Hay cargos en revisión. Verifica el respaldo, la línea original y las pólizas del mes.</p>}
    {free.length>0 && <details><summary className="cursor-pointer">Comisiones sin vincular</summary>
      {free.map(f=><div className="border-t py-2" key={f.packet}><Cargo fee={f}/>{!f.valid && <p>Requiere revisión</p>}</div>)}
    </details>}
    <fieldset disabled={!!confirm} className="min-w-0 space-y-3">
      {x.links.map(l=><div key={l.packet}>
        {!l.valid && <p role="alert">Vínculo en revisión. Verifica el emisor, el CFDI, la póliza y su respaldo. Comprueba la evidencia antes de retirar el vínculo.</p>}
        <details open={!l.valid||release===l.packet}><summary className="cursor-pointer">Cotejo {l.valid?'vigente':'en revisión'} · {l.detail.invoice.uuid} · {l.detail.items.length===1?'Concepto '+l.detail.items[0]!.n:l.detail.items.length+' cargos'} · Acuse {l.packet.slice(-8)}</summary>
          <Cotejo data={l.detail}/><p>Acuse de preparación {l.packet}</p>
          {prep && <Button onClick={()=>{clear();select('');remove(release===l.packet?'':l.packet);}}>
            {release===l.packet?'Cancelar retiro':'Retirar vínculo'}</Button>}
        </details>
      </div>)}
      {pending && <div className="space-y-2">
        <h5 className="font-semibold">Pendiente de revisión · {withdrawing?'Retirar vínculo':'Vincular comisiones'}</h5>
        <p>{pending.reason}</p>
        <Cotejo data={pending.detail}/>
        {pending.stale && <p role="alert">La propuesta venció o cambió la evidencia o la autorización. Devuélvela para preparar otra.</p>}
        {pending.mine && <p>Otra persona debe revisar tu propuesta.</p>}
      </div>}
      {!pending && !previous && !!x.invoices.length && <>
        <label className="block">CFDI recibido del banco
          <select name="feeInvoice" className={field + ' erp-select-standalone'} value={selected} onChange={e=>{clear();select(e.target.value);}}>
            <option value="">Selecciona el CFDI del mes</option>
            {x.invoices.map(i=><option value={i.id} key={i.id}>{i.day} · {i.name} · {i.folio} · {i.uuid}</option>)}
          </select></label>
        {d && <>
          <Documento invoice={d}/>
          <div className="rounded bg-slate-50 p-2">{totals(x,d,items).filter(i=>!i.other).map(i=><div key={i.n} className="py-1">
            <p>Concepto {i.n} · {i.description} · Base {i.base} e IVA {i.vat} MXN</p>
            <p>Por asignar · Base {formatAmount(i.leftBase)} MXN · IVA {formatAmount(i.leftVat)} MXN</p>
          </div>)}</div>
          {!eligible.length && <p>Sin comisiones disponibles del mismo mes. Revisa los cotejos existentes y el desglose de la transferencia.</p>}
          {eligible.some(f=>!issuerCovers(x,d,f)) && <p role="alert">Falta autorizar el RFC del emisor para la cuenta y las fechas del cargo y del CFDI. Revisa Emisores bancarios.</p>}
          {prep && eligible.map(f=><div className="rounded border p-2" key={f.packet}>
            <Cargo fee={f}/>
            <label>Concepto para este cargo
              <select disabled={!issuerCovers(x,d,f)} className={field + ' erp-select-standalone'} name={'feeConcept-'+f.packet} value={assign[f.packet]||''}
                onChange={e=>{verify(false);setAssign({...assign,[f.packet]:Number(e.target.value)});}}>
                <option value="">Dejar sin asignar</option>
                {d.items.filter(i=>!i.other).map(i=><option key={i.n} value={i.n}>{i.n} · {i.description} · {i.base} + {i.vat} MXN</option>)}
              </select></label>
          </div>)}
          {!!items.length && !ok && <p role="alert">Comprueba la cuenta, el emisor y el saldo de base e IVA por concepto.
            Se admiten hasta 100 comisiones completas de una cuenta por propuesta.</p>}
        </>}
      </>}
      {!!steps.length && (!prep || plan) && <>
        {withdrawing && <p>Si existe un dictamen de IVA activo, primero solicita y autoriza su reversión. Al retirar el cotejo podrás vincular las comisiones a otro XML.
          Se conservan los acuses y las pólizas, incluidos los servicios ya aprobados. Los renglones bancarios siguen ocupados.
          Cada servicio conserva su obligación de revisión en el CFDI original.</p>}
        {(steps.includes('prepare')||steps.includes('approve')) && <label className="block">
          <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="feeVerified" type="checkbox" checked={verified} onChange={e=>verify(e.target.checked)}/>{' '}
          {withdrawing?'Verifiqué el motivo del retiro, el CFDI y los cargos que quedarán sin vincular.':
            'Verifiqué el RFC emisor del banco, la cuenta, las referencias y los importes de cada concepto.'}</label>}
        <label className="block">Motivo del cotejo o de la decisión
          <textarea name="feeReason" className={field} maxLength={400} placeholder="De 12 a 400 caracteres"
            value={reason} onChange={e=>note(e.target.value)}/></label>
        {steps.map(s=><Button key={s} disabled={!ready || (!verified && s!=='reject')} onClick={()=>ask(s)}>{actions[s]}</Button>)}
      </>}
    </fieldset>
    {confirm && <div className="rounded bg-blue-50 p-3">
      <p>{actions[confirm]} · {withdrawing?'Retiro':'Vínculo'} · {x.year} · {pending?.detail.invoice.uuid??previous?.detail.invoice.uuid??d?.uuid}</p>
      <Button onClick={()=>ask(undefined)}>Volver</Button>{' '}
      <Button variant="primary" onClick={()=>send(confirm,reason,verified,plan)}>Confirmar en el laboratorio</Button>
    </div>}
    <details><summary className="cursor-pointer">Historial de cotejos · {x.history.length}</summary>
      {x.history.map(h=><div key={h.request} className="border-t py-1">
        <p>{h.at.slice(0,10)} · {h.release?'Retiro':'Vínculo'} · {h.step==='prepare'?'Propuesta':h.step==='approve'?'Aprobación':'Devolución'}</p>
        <p>{h.uuid} · {h.count===1?'1 cargo':h.count+' cargos'} · {h.reason}</p>
        <p>Responsable {h.actor} · Acuse {h.request} · Propuesta {h.packet}</p>
      </div>)}
    </details>
  </div>;
}

type PanelProps=MatchScope & {onApproved?:()=>Promise<void>};
export function ConciliacionComisiones(scope:PanelProps) {
  return <Secciones key={[scope.company,scope.year,scope.book].join('/')} {...scope}/>;
}
function Secciones(scope:PanelProps){
  const [issuer,changedIssuer]=useState(0),[match,changedMatch]=useState(0),[services,changedServices]=useState(0);
  return <>
    <EmisoresComisiones {...scope} onApproved={async()=>{changedIssuer(n=>n+1);await scope.onApproved?.();}}/>
    <Panel key={issuer} {...scope} onApproved={async()=>{changedMatch(n=>n+1);await scope.onApproved?.();}}/>
    <ServiciosMixtos key={issuer+'-'+match} {...scope} onApproved={async()=>{changedServices(n=>n+1);await scope.onApproved?.();}}/>
    <DictamenComisiones key={issuer+'-'+match+'-'+services} {...scope}/>
  </>;
}
function Panel(scope:PanelProps) {
  const [x,set]=useState<MatchView>(),[busy,working]=useState(false),[error,fail]=useState(false);
  const [receipt,ack]=useState(''),active=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  async function run(...cmd:Parameters<Props['send']>|[]){
    if(lock.current) return;
    lock.current=true;working(true);fail(false);ack('');
    try{
      if(x && cmd.length){
        const result=await sendMatch(x,...cmd);
        if(!active.current) return;
        ack(result.request);
        if(result.step==='approve') await scope.onApproved?.();
        if(!active.current) return;
      }
      const current=await loadFees(scope);
      if(active.current) set(current);
    }catch{if(active.current){set(undefined);fail(true);}}
    finally{lock.current=false;if(active.current) working(false);}
  }
  return <section aria-label="Cotejo de comisiones" className="min-w-0 space-y-2 wrap-anywhere rounded border p-3 print:hidden">
    <h4 className="font-semibold">Comisiones y CFDI bancarios · {scope.year}</h4>
    <p>Vincula el XML a los cargos ya registrados. El cotejo conserva los saldos y deja pendiente el dictamen fiscal.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <Button onClick={()=>{set(undefined);void run();}}>{x?'Actualizar comisiones':'Consultar comisiones'}</Button>
      {busy && <p role="status">Comprobando el libro y la evidencia…</p>}
      {error && <p role="alert">Consulta de nuevo las comisiones y el último acuse. Verifica acceso bancario, permisos del despacho y vigencia del expediente antes de reintentar.</p>}
      {receipt && <p role="status">Decisión registrada · Acuse {receipt}</p>}
      {x && <MesaComisiones key={x.revision+'/'+x.digest} x={x} send={(...args)=>void run(...args)}/>}
    </fieldset>
  </section>;
}
