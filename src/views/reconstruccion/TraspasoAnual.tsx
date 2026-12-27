import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Button} from '../../components/ui/Button';
import {ChangedDiary} from '../../lib/rebuild-approval';
import {previewNext,type NextDiary,type NextDetail} from '../../lib/rebuild-next';
import {transitAccounts} from '../../lib/rebuild-bank-transfer';
import {isYearLine,receivedInJanuary,yearTransferChoice} from '../../lib/rebuild-year-transfer';
import type {ProposedPayment} from './AplicacionCartera';
import {SelectorMovimiento} from './SelectorMovimiento';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
function canSend(x:NextDiary){
  const routes=x.yearTransfers?.destinations;
  return !!routes && x.year<9998 && transitAccounts(x).length>0 &&
    x.bankLines.some(b=>isYearLine(b,x.year,false) &&
      routes.some(d=>d.bankId!==b.bankId && d.previous!==b.previous && d.account!==b.account));
}
export function hasYearTransfer(x:NextDiary){
  return !x.closed && x.enabled && (!!x.yearTransfers?.pending.length || canSend(x));
}
export function DetalleTraspasoAnual({d,x}:{d:NextDetail;x?:NextDiary}){
  const p=d.payment,t=p?.yearTransfer;
  if(!p || !t) return null;
  const target=x?.yearTransfers?.destinations.find(b=>b.account===t.destination && b.bankId===t.bankId);
  const destination=x?.accounts.find(a=>a.id===t.destination);
  const via=x?.accounts.find(a=>a.id===t.transit);
  return <div className="space-y-1 rounded border bg-slate-50 p-2 wrap-anywhere">
    <p className="font-semibold">Traspaso entre ejercicios · {t.reference} · {p.amount} MXN</p>
    <p>{p.bank.label}</p>
    <p>Destino · {destination?.code} · {target?target.bank+' •••• '+target.last4:destination?.name??t.destination}</p>
    <p>Fondos en tránsito · {via?via.code+' · '+via.name:t.transit}</p>
    {t.direction==='out'?<p>El saldo queda en tránsito hasta que el despacho confirme el abono de enero en la cuenta de destino.</p>:
      <p>Este abono liquida la salida del {t.sourceDate}. Póliza de origen · {t.packet}</p>}
    <details><summary>Renglón del estado de cuenta</summary>
      <p>Estado {p.bank.statement} · Versión {p.bank.version} · Movimiento {p.bank.line}</p>
    </details>
  </div>;
}
type Props={opening:NextDiary;onReady:(p?:ProposedPayment)=>void;children?:ReactNode};
export function TraspasoAnual({opening:x,onReady,children}:Props){
  const open=x.yearTransfers?.pending??[];
  const [arrival,change]=useState(!!open.length),[packet,choose]=useState('');
  const [line,pick]=useState(''),[target,select]=useState(''),[via,assign]=useState(''),[ref,setRef]=useState('');
  const [checked,confirm]=useState(false),[busy,work]=useState(false),[error,fail]=useState('');
  const mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const old=open.find(v=>v.packet===packet);
  const candidates=x.bankLines.filter(b=>arrival?(old && receivedInJanuary(b,old,x.year)):isYearLine(b,x.year,false));
  const bank=candidates.find(b=>b.line===line);
  const targets=x.yearTransfers?.destinations.filter(a=>bank && a.bankId!==bank.bankId &&
    a.previous!==bank.previous && a.account!==bank.account)??[];
  const accounts=transitAccounts(x);
  const command=yearTransferChoice.safeParse(bank && {line,statement:bank.statement,version:bank.version,
    yearTransfer:arrival?{direction:'in',packet,confirmed:checked}:
      {direction:'out',destination:target,transit:via,reference:ref.trim().toUpperCase(),confirmed:checked}});
  function clear(){onReady();confirm(false);fail('');}
  function reset(){pick('');select('');assign('');setRef('');clear();}
  async function preview(){
    if(lock.current || !command.success) return;
    lock.current=true;work(true);fail('');onReady();
    try{
      const choice=command.data;
      const plan=await previewNext(x,choice);
      if(mounted.current) onReady({choice,plan});
    }catch(e){
      if(mounted.current) fail(e instanceof ChangedDiary?e.message:'Verifica el folio del banco, los dos permisos y la versión del estado de cuenta.');
    }finally{lock.current=false;if(mounted.current) work(false);}
  }
  return <div className="min-w-0 space-y-2">
    <fieldset className="min-w-0 space-y-2" disabled={busy}>
      <legend className="font-semibold">Traspaso entre ejercicios</legend>
      <p>Entre cuentas propias en pesos. Requiere el mismo importe y folio en ambos estados. Registra las comisiones por separado.</p>
      <label className="block">Etapa
        <select className={field + ' erp-select-standalone'} name="yearDirection" value={arrival?'in':'out'}
          onChange={e=>{change(e.target.value==='in');choose('');reset();}}>
          {canSend(x) && <option value="out">Salida en diciembre de {x.year}</option>}
          {open.length>0 && <option value="in">Recepción en enero de {x.year}</option>}
        </select>
      </label>
      {arrival?(open.length?<label className="block">Traspaso pendiente de diciembre
        <select className={field + ' erp-select-standalone'} name="yearPacket" value={packet} onChange={e=>{choose(e.target.value);reset();}}>
          <option value="">Elige la salida aprobada</option>
          {open.map(t=><option key={t.packet} value={t.packet}>{t.sourceDate} · {t.reference} · {t.amount} MXN</option>)}
        </select></label>:<p role="status">No hay salidas disponibles. Si esperabas una, revisa el cierre anterior, el soporte y tus permisos en ambos años.</p>):
        <p>Confirma con el comprobante que el abono corresponde a enero. El importe quedará en tránsito hasta aprobar su llegada.</p>}
      {(!arrival || old) && <SelectorMovimiento key={arrival?packet:'out'} name="yearBankLine"
        label={arrival?'Abono en enero':'Salida en diciembre'} placeholder="Elige el movimiento" lines={candidates}
        value={line} onChange={v=>{reset();pick(v);}}/>}
      {old && !candidates.length && <p role="status">Falta el abono exacto en el estado de enero de la cuenta destino.</p>}
      {bank && !arrival && <>
        <label className="block">Banco de destino
          <select name="yearTarget" className={field + ' erp-select-standalone'} value={target} onChange={e=>{select(e.target.value);clear();}}>
            <option value="">Elige otra cuenta propia</option>
            {targets.map(a=><option key={a.account} value={a.account}>{a.bank} · •••• {a.last4} · MXN</option>)}
          </select></label>
        {accounts.length?<label className="block">Auxiliar de fondos en tránsito
          <select name="yearTransit" className={field + ' erp-select-standalone'} value={via} onChange={e=>{assign(e.target.value);clear();}}>
            <option value="">Elige el auxiliar</option>
            {accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select></label>:<p role="alert">Solicita al despacho un auxiliar 121 de fondos en tránsito en MXN, sin saldo ni otra salida pendiente.</p>}
        <label className="block">Folio exacto del banco
          <input className={field} name="yearReference" value={ref} maxLength={64} onChange={e=>{setRef(e.target.value);clear();}}/>
          Usa de 4 a 64 letras, números, puntos, guiones, diagonales o guiones bajos.</label>
      </>}
      {bank && <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="yearConfirmed" checked={checked}
        onChange={e=>{clear();confirm(e.target.checked);}}/> Verifiqué la titularidad, el folio, la fecha y el importe de {bank.amount.replace(/^-/,'')} MXN con el comprobante de {arrival?'enero':'diciembre'}.</label>}
      <Button type="button" disabled={!command.success || busy} onClick={preview}>Revisar traspaso entre ejercicios</Button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
    {children}
  </div>;
}
