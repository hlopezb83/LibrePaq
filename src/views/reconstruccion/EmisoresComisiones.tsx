import {useLayoutEffect,useRef,useState} from 'react';
import {Button} from '../../components/ui/Button';
import {issuerEligible,issuerSteps,loadIssuers,sendIssuer,
  type IssuerDetail,type IssuerView,type IssuerInput} from '../../lib/rebuild-fee-issuers';
import type {MatchScope,MatchStep} from '../../lib/rebuild-fee-match';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const action={prepare:'Proponer emisor',approve:'Aprobar emisor',reject:'Devolver propuesta'};
function label(b:IssuerDetail['account']){return b.bank+' · •••• '+b.last4+' · '+b.currency;}
function Detail({d}:{d:IssuerDetail}){
  return <div className="space-y-1">
    <p className="font-semibold">{label(d.account)} · RFC {d.rfc}</p>
    <p>Del {d.from} al {d.to} · {d.support.label}</p>
    <details><summary className="cursor-pointer">Identidad y soporte</summary>
      <p>Cuenta de LibreCarga {d.account.bankId}</p><p>Documento {d.support.id}</p><p>Huella {d.support.digest}</p>
    </details>
  </div>;
}
type Props={x:IssuerView;send:(step:MatchStep,reason:string,verified:boolean,cmd?:IssuerInput)=>void};
export function MesaEmisores({x,send}:Props){
  const [bank,pick]=useState(''),[rfc,name]=useState(''),[from,start]=useState(''),[to,end]=useState('');
  const [document,support]=useState(''),[revoke,remove]=useState(''),[reason,note]=useState('');
  const [verified,check]=useState(false),[confirm,ask]=useState<MatchStep>();
  const steps=issuerSteps(x),prep=steps.includes('prepare'),pending=x.pending;
  const cmd:IssuerInput=revoke?{revoke}:{bankId:bank,rfc,from,to,document};
  const eligible=issuerEligible(x,cmd);
  const account=x.accounts.find(b=>b.bankId===bank);
  const active=x.active.find(a=>a.packet===revoke);
  const withdrawing=!!(pending?.detail.revoke||revoke);
  const titles=withdrawing?{...action,prepare:'Proponer baja',approve:'Aprobar baja'}:action;
  const ready=reason.trim().length>=12 && reason.length<=400 && (!prep||eligible);
  const update=()=>{check(false);note('');ask(undefined);};
  return <div className="space-y-3">
    {x.blocked && <p role="alert">Revisa el estado del diario y las propuestas pendientes antes de continuar.</p>}
    {x.affected>0 && <p role="alert">Cotejos sin emisor vigente en sus fechas · {x.affected}. Revisa los acuses y retira los vínculos afectados antes de repetir el cotejo.</p>}
    <fieldset className="min-w-0 space-y-3" disabled={!!confirm}>
      {!x.active.length && <p>Este libro aún no tiene emisores autorizados.</p>}
      {x.active.map(a=><div key={a.packet} className="space-y-1 rounded border p-2">
        <Detail d={a}/>
        {!a.valid && <p role="alert">Cambió la cuenta, la evidencia o la situación del emisor. Revisa la autorización y solicita la baja.</p>}
        <p>Acuse {a.packet}</p>
        {prep && <Button onClick={()=>{update();remove(revoke===a.packet?'':a.packet);}}>
          {revoke===a.packet?'Cancelar baja':'Retirar autorización'}</Button>}
      </div>)}
      {pending && <div className="space-y-1 rounded bg-slate-50 p-2">
        <h5 className="font-semibold">{withdrawing?'Baja propuesta':'Emisor propuesto'}</h5>
        <Detail d={pending.detail}/><p>{pending.reason}</p>
        {pending.mine && <p>Otra persona debe revisar tu propuesta.</p>}
        {pending.stale && <p role="alert">La propuesta venció o cambiaron la evidencia o los permisos. Devuélvela para preparar otra.</p>}
      </div>}
      {prep && !revoke && <>
        {!x.accounts.length && <p>Comprueba la vinculación de las cuentas de LibreCarga y su vigencia en el libro.</p>}
        {!x.documents.length && <p>Incorpora el soporte del banco al expediente fiscal de este ejercicio.</p>}
        <label className="block">Cuenta bancaria
          <select name="issuerBank" aria-label="Cuenta bancaria" className={field + ' erp-select-standalone'} value={bank} onChange={e=>{
            const b=x.accounts.find(a=>a.bankId===e.target.value);
            pick(e.target.value);start(b?.from??'');end(b?.to??'');name('');support('');update();
          }}>
            <option value="">Selecciona la cuenta real</option>
            {x.accounts.map(b=><option key={b.bankId} value={b.bankId}>{label(b)}</option>)}
          </select>
        </label>
        <label className="block">RFC emisor
          <input name="issuerRfc" value={rfc} className={field} maxLength={12}
            onChange={e=>{name(e.target.value.trim().toUpperCase());update();}}/>
        </label>
        <div className="grid gap-2 md:grid-cols-2">
          <label>Vigencia desde<input type="date" name="issuerFrom" min={account?.from} max={account?.to} value={from}
            className={field} onChange={e=>{start(e.target.value);update();}}/></label>
          <label>Vigencia hasta<input type="date" name="issuerTo" min={from} max={account?.to} value={to}
            className={field} onChange={e=>{end(e.target.value);update();}}/></label>
        </div>
        <label className="block">Soporte del emisor
          <select name="issuerDocument" aria-label="Soporte del emisor" className={field + ' erp-select-standalone'} value={document} onChange={e=>{support(e.target.value);update();}}>
            <option value="">Selecciona evidencia del expediente</option>
            {x.documents.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        {account && document && rfc && !eligible && <p role="alert">Comprueba el RFC y la vigencia de la cuenta. Dos autorizaciones de la misma cuenta no pueden compartir fechas.</p>}
      </>}
      {withdrawing && <p role="alert">La baja conserva los movimientos y deja en revisión los cotejos de esta autorización.</p>}
      {!!steps.length && <>
        {steps.some(s=>s!=='reject') && <label className="block">
          <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="issuerVerified" type="checkbox" checked={verified} onChange={e=>check(e.target.checked)}/>{' '}
          Verifiqué la cuenta, el RFC y la evidencia</label>}
        <label className="block">Motivo del emisor
          <textarea name="issuerReason" className={field} maxLength={400} value={reason} placeholder="De 12 a 400 caracteres"
            onChange={e=>note(e.target.value)}/></label>
        {steps.map(s=><Button key={s} disabled={!ready || (!verified && s!=='reject')} onClick={()=>ask(s)}>{titles[s]}</Button>)}
      </>}
    </fieldset>
    {confirm && <div className="space-y-2 rounded bg-blue-50 p-2">
      <p>{titles[confirm]} · {pending?.detail.rfc??active?.rfc??rfc} · {x.year}</p>
      <Button onClick={()=>ask(undefined)}>Volver</Button>{' '}
      <Button variant="primary" onClick={()=>send(confirm,reason,verified,prep?cmd:undefined)}>Confirmar decisión del emisor</Button>
    </div>}
    <details><summary className="cursor-pointer">Historial de emisores · {x.history.length}</summary>
      {x.history.map(h=><div className="border-t py-1" key={h.request}>
        <p>{h.at.slice(0,10)} · {h.detail.revoke?'Baja':'Alta'} · {h.step==='prepare'?'Propuesta':h.step==='approve'?'Aprobación':'Devolución'}</p>
        <Detail d={h.detail}/><p>{h.reason}</p><p>Responsable {h.actor} · Acuse {h.request} · Propuesta {h.packet}</p>
      </div>)}
    </details>
  </div>;
}
type PanelProps=MatchScope & {onApproved?:()=>Promise<void>};
export function EmisoresComisiones(scope:PanelProps) {
  return <Panel key={[scope.company,scope.year,scope.book].join('/')} {...scope}/>;
}
function Panel(scope:PanelProps){
  const [x,set]=useState<IssuerView>(),[busy,working]=useState(false),[error,fail]=useState(false);
  const [receipt,ack]=useState(''),mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function run(...args:Parameters<Props['send']>|[]){
    if(lock.current)return;
    lock.current=true;working(true);fail(false);ack('');
    try{
      if(x && args.length){
        const response=await sendIssuer(x,...args);
        if(!mounted.current)return;
        ack(response.request);
        if(response.step==='approve')await scope.onApproved?.();
        if(!mounted.current)return;
      }
      const current=await loadIssuers(scope);
      if(mounted.current)set(current);
    }catch{if(mounted.current){set(undefined);fail(true);}}
    finally{lock.current=false;if(mounted.current)working(false);}
  }
  return <section aria-label="Emisores bancarios" className="min-w-0 space-y-2 wrap-anywhere rounded border p-3 print:hidden">
    <h4 className="font-semibold">Emisores bancarios · {scope.year}</h4>
    <p>Verifica qué RFC factura las comisiones de cada cuenta. La vigencia debe cubrir el cargo y el CFDI. El despacho revisa la evidencia antes de autorizar.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <Button onClick={()=>{set(undefined);void run();}}>{x?'Actualizar emisores':'Consultar emisores'}</Button>
      {busy && <p role="status">Consultando la cuenta y sus autorizaciones…</p>}
      {error && <p role="alert">Consulta el historial antes de reintentar. Revisa la cuenta, el RFC, las fechas, el soporte y los permisos del despacho.</p>}
      {receipt && <p role="status">Decisión del emisor registrada · Acuse {receipt}. Actualiza el cotejo y el dictamen.</p>}
      {x && <MesaEmisores key={x.revision+'/'+x.digest} x={x} send={(...args)=>void run(...args)}/>}
    </fieldset>
  </section>;
}
