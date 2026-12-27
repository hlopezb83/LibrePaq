import {useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Button} from '../../components/ui/Button';
import {previewNext,type NextDiary,type NextDetail} from '../../lib/rebuild-next';
import {ChangedDiary} from '../../lib/rebuild-approval';
import {matchesRefund,refundSources,validRefund,type RefundChoice} from '../../lib/rebuild-refunds';
import {formatAmount} from '../../shared/rebuild-comparison';
import {SelectorMovimiento} from './SelectorMovimiento';
import type {ProposedPayment} from './AplicacionCartera';

export const refundLabel='Reembolso de comisión bancaria';
const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const fixed=(n:string)=>/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(n)?
  n.split('.')[0]+'.'+(n.split('.')[1]??'').padEnd(2,'0'):'';
type Props={opening:NextDiary;onReady:(p?:ProposedPayment)=>void;children?:ReactNode};

export function hasRefunds(x:NextDiary){
  const sources=refundSources(x);
  return !!sources.undo.length || (!!sources.fees.length && x.bankLines.some(b=>!b.amount.startsWith('-')));
}
export function DetalleReembolso({d}:{d:NextDetail}) {
  const p=d.payment,r=p?.refund;
  if(!p || !r) return null;
  return <div className="min-w-0 space-y-1 rounded border bg-slate-50 p-2 wrap-anywhere">
    <p className="font-semibold">{r.reverse?'Reversión de reembolso':refundLabel} · {p.amount} {p.currency}</p>
    <p>Abono del estado · {p.bank.label}</p>
    <p>Comisión devuelta · {r.amount} {p.currency} · IVA devuelto · {r.vat} {p.currency}</p>
    {p.currency==='USD' && <p>Importes históricos · comisión {r.amountMxn} MXN · IVA {r.vatMxn} MXN.
      El banco registró {p.paidMxn} MXN a {p.rate} MXN por USD. Diferencia cambiaria del reembolso · {p.fx} MXN.</p>}
    <p>{r.reverse?'La contrapartida restaura el saldo y libera el abono original para corregirlo.':
      'El tratamiento fiscal queda pendiente. El cierre requiere revisar la devolución y su comprobante.'}</p>
    <details><summary>Rastreo de la operación</summary>
      <p>Comisión · {r.packet}</p>{r.reverse && <p>Reembolso a revertir · {r.reverse}</p>}
      <p>Estado {p.bank.statement} · Versión {p.bank.version} · Renglón {p.bank.line}</p>
    </details>
  </div>;
}
export function ReembolsoApertura({opening:x,onReady,children}:Props){
  const [reverse,setReverse]=useState(false),[packet,setPacket]=useState(''),[line,setLine]=useState('');
  const [amount,setAmount]=useState(''),[vat,setVat]=useState(''),[rate,setRate]=useState('');
  const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const {fees,undo}=useMemo(()=>refundSources(x),[x]);
  const f=fees.find(v=>v.packet===packet),prior=undo.find(v=>v.packet===packet);
  const entries=useMemo(()=>f?x.bankLines.filter(b=>matchesRefund(f,b)):[],[x.bankLines,f]);
  const bank=reverse?prior?.bank:entries.find(b=>b.line===line);
  const fx=bank?.currency==='MXN'?'1':rate;
  const ready=!!bank && (reverse?!!prior:!!f && validRefund(f,bank,fixed(amount),fixed(vat),fx));
  function clear(){onReady();setChecked(false);setError('');}
  function reset(id:string){setPacket(id);setLine('');setAmount('');setVat('');setRate('');clear();}
  async function preview(){
    if(!ready || !checked || !bank || lock.current) return;
    lock.current=true;setBusy(true);setError('');onReady();
    const source={line:bank.line,statement:bank.statement,version:bank.version};
    const choice:RefundChoice=reverse?{...source,undoRefund:packet}:
      {...source,rate:fx,refund:{packet,amount:fixed(amount),vat:fixed(vat)}};
    try{
      const plan=await previewNext(x,choice);
      if(mounted.current)onReady({choice,plan});
    }catch(e){
      if(mounted.current)setError(e instanceof ChangedDiary?e.message:
        'Actualiza el diario. Revisa el soporte y el saldo. Si existe un dictamen de IVA vigente, primero solicita su reversión.');
    }finally{
      if(mounted.current)setBusy(false);
      lock.current=false;
    }
  }
  return <div className="min-w-0 space-y-2">
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <legend className="font-semibold">{refundLabel}</legend>
      {undo.length>0 && <label className="block">
        <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="refundReverse" checked={reverse} onChange={e=>{setReverse(e.target.checked);reset('');}}/>
        {' '}Revertir una aplicación incorrecta
      </label>}
      {reverse?<><p>Revierte primero la aplicación más reciente de cada comisión. La contrapartida conserva la fecha del abono original.</p>
        <label className="block">Reembolso autorizado
          <select name="refundUndo" className={field + ' erp-select-standalone'} value={packet} onChange={e=>reset(e.target.value)}>
            <option value="">Elige el reembolso</option>
            {undo.map(v=><option key={v.packet} value={v.packet}>{v.bank.label} · {v.packet}</option>)}
          </select>
        </label>
      </>:<>
        <p>Captura cada abono por separado. Si el banco devolvió únicamente IVA, escribe cero en comisión. Si devolvió sólo la comisión, escribe cero en IVA.</p>
        <label className="block">Comisión de origen
          <select name="refundFee" className={field + ' erp-select-standalone'} value={packet} onChange={e=>reset(e.target.value)}>
            <option value="">Elige el cargo original</option>
            {fees.map(v=><option key={v.packet} value={v.packet}>{v.bank.label} · {v.packet}</option>)}
          </select>
        </label>
        {f && <>
          <p>Disponible · comisión {formatAmount(f.amountLeft)} {f.bank.currency} · IVA {formatAmount(f.vatLeft)} {f.bank.currency}</p>
          <SelectorMovimiento name="refundBank" label="Abono en la misma cuenta" placeholder="Elige el abono"
            lines={entries} value={line} onChange={id=>{setLine(id);setAmount('');setVat('');setRate('');clear();}}/>
          {!entries.length && <p>No hay abonos compatibles con la fecha, la cuenta y el saldo de esta comisión.</p>}
        </>}
        {bank && <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label>Comisión devuelta {bank.currency}
            <input className={field} value={amount} inputMode="decimal" name="refundAmount" onChange={e=>{setAmount(e.target.value);clear();}}/>
          </label>
          <label>IVA devuelto {bank.currency}
            <input className={field} value={vat} inputMode="decimal" name="refundVat" onChange={e=>{setVat(e.target.value);clear();}}/>
          </label>
          {bank.currency==='USD' && <label>MXN por USD del abono
            <input className={field} value={rate} inputMode="decimal" name="refundRate" onChange={e=>{setRate(e.target.value);clear();}}/>
          </label>}
        </div>}
        {bank && !ready && <p role="status">Ambos importes deben sumar {bank.amount} {bank.currency} y respetar los saldos disponibles.</p>}
        <p>Una devolución confirmada requiere revisión fiscal y mantiene el cierre bloqueado. Antes de aplicarla, revierte cualquier dictamen vigente de la comisión.</p>
      </>}
      <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="refundChecked" disabled={!ready} checked={checked}
        onChange={e=>{clear();setChecked(e.target.checked);}}/> {reverse?'Verifiqué el reembolso a revertir y su abono original.':
        'Cotejé el cargo, el abono y el desglose documentado de la devolución.'}</label>
      <Button type="button" disabled={!ready || !checked} onClick={preview}>{reverse?'Ver contrapartida':'Ver reembolso'}</Button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
    {children}
  </div>;
}
