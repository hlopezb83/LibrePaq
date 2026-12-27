import {useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {SelectorMovimiento} from './SelectorMovimiento';
import {ChangedDiary} from '../../lib/rebuild-approval';
import {Button} from '../../components/ui/Button';
import {previewNext,type NextDiary,type NextDetail} from '../../lib/rebuild-next';
import {createTransfer,crossesMonth,transitAccounts,transferAmount,transferTarget,usesDollars} from '../../lib/rebuild-bank-transfer';
import {formatAmount} from '../../shared/rebuild-comparison';
import type {ProposedPayment} from './AplicacionCartera';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
function title(from:string,to:string) {
  return from===to?'Traspaso entre cuentas propias':from==='USD'?'Venta de dólares':'Compra de dólares';
}
type Props={opening:NextDiary;onReady:(p?:ProposedPayment)=>void;children?:ReactNode};
export function DetalleTraspaso({d}:{d:NextDetail}){
  const p=d.payment,into=p?.targetBank;
  if(!p || p.kind!=='transfer' || !into) return null;
  return <div className="min-w-0 space-y-1 rounded border bg-slate-50 p-2 wrap-anywhere">
    <p className="font-semibold">{title(p.bank.currency,into.currency)} · {p.paidMxn} MXN</p>
    <p>Salida · {p.bank.label} · {p.bank.amount} {p.bank.currency}</p>
    <p>Entrada · {into.label} · {into.amount} {into.currency}</p>
    {usesDollars(p.bank,into) && <p>Tipo de cambio documentado · {p.bank.currency==='USD'?p.rate:d.lines[1]?.rate} MXN por USD</p>}
    {p.transit && <p>El {p.bank.date} se carga {p.transit.code} · {p.transit.name}.
      El {into.date} se abona el mismo auxiliar por {p.paidMxn} MXN. Las dos pólizas se autorizan juntas.</p>}
    <details><summary>Renglones de los dos estados bancarios</summary>
      {[p.bank,into].map(b=><p key={b.line}>{b.date} · Estado {b.statement} · Versión {b.version} · Renglón {b.line}</p>)}
    </details>
  </div>;
}
export function TraspasoApertura({opening:x,onReady,children}:Props){
  const [source,pick]=useState(''),[target,choose]=useState(''),[exchange,change]=useState('');
  const [via,setVia]=useState('');
  const [verified,check]=useState(false),[busy,working]=useState(false),[error,fail]=useState('');
  const mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const exits=useMemo(()=>x.bankLines.filter(b=>b.amount.startsWith('-')),[x.bankLines]);
  const out=exits.find(b=>b.line===source);
  const arrivals=useMemo(()=>out?x.bankLines.filter(b=>transferTarget(out,b,true)):[],[x.bankLines,out]);
  const into=arrivals.find(b=>b.line===target);
  const transit=!!out && !!into && crossesMonth(out,into);
  const candidates=useMemo(()=>transitAccounts(x),[x]);
  const selected=transit?candidates.find(a=>a.id===via):undefined;
  const needsRate=out && into && usesDollars(out,into);
  const rate=needsRate?exchange:'1';
  const paid=out && into?transferAmount(out,into,rate,transit):null;
  const valid=!!paid && (!transit || !!selected);
  function clear(){check(false);fail('');onReady();}
  async function preview(){
    if(lock.current || !out || !into || !verified || !valid) return;
    working(true);lock.current=true;fail('');onReady();
    try{
      const choice=createTransfer(out,into,rate,selected?.id);
      const plan=await previewNext(x,choice);
      if(mounted.current)onReady({choice,plan});
    }catch(e){
      if(mounted.current) fail(e instanceof ChangedDiary?e.message:'Actualiza el diario y verifica que ambos renglones sigan libres y los importes coincidan.');
    }finally{
      if(mounted.current) working(false);
      lock.current=false;
    }
  }
  return <div className="min-w-0 space-y-2">
    <fieldset className="min-w-0 space-y-2" disabled={busy}>
      <legend className="font-semibold">Traspaso entre cuentas propias</legend>
      <p>Elige un egreso y un ingreso de esta empresa en el mismo ejercicio. El ingreso puede ser del mismo día o posterior. Si cambias de moneda, usa el tipo de cambio del comprobante del banco.</p>
      <SelectorMovimiento name="transferSource" label="Salida de la cuenta de origen" placeholder="Elige el egreso"
        lines={exits} value={source} onChange={id=>{pick(id);choose('');change('');setVia('');clear();}}/>
      {out && <SelectorMovimiento key={out.line} name="transferTarget" label="Abono en otra cuenta propia"
        placeholder="Elige el ingreso" lines={arrivals} value={target} onChange={id=>{choose(id);change('');setVia('');clear();}}/>}
      {out && !arrivals.length && <p>No hay un ingreso compatible. Revisa el estado de la otra cuenta. Si el ingreso corresponde a otro ejercicio, déjalo pendiente para revisión contable.</p>}
      {transit && out && into && <div className="space-y-2 rounded border bg-slate-50 p-2">
        <p>El banco de origen registra la salida el {out.date} y el de destino recibe el dinero el {into.date}.
          Se prepararán dos pólizas vinculadas. Adjunta el comprobante exclusivo de la operación en el mes de salida.</p>
        {candidates.length?<label className="block">Auxiliar de fondos en tránsito
          <select name="transferTransit" className={field + ' erp-select-standalone'} value={via} onChange={e=>{setVia(e.target.value);clear();}}>
            <option value="">Elige el auxiliar autorizado por el despacho</option>
            {candidates.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name} · MXN</option>)}
          </select></label>:<p role="alert">Falta un auxiliar disponible. Pide al despacho revisar el catálogo de esta apertura.
            Debe ser un activo deudor en MXN, de grupo 121, sin saldo y dedicado a fondos en tránsito. Deja ambos renglones pendientes.</p>}
      </div>}
      {needsRate && <label className="block">Tipo de cambio documentado en MXN por USD
        <input className={field} name="transferRate" value={exchange} inputMode="decimal"
          onChange={e=>{change(e.target.value);clear();}}/></label>}
      {out && into && <>
        {paid?<p role="status">{title(out.currency,into.currency)} por {formatAmount(paid)} MXN. Las comisiones se registran por separado.</p>:
          <p role="alert">Verifica el tipo de cambio. Ambos importes deben coincidir al centavo en pesos.</p>}
        {!transit && out.date!==into.date && <p>La póliza se registra el {out.date}. El ingreso del {into.date} se conserva como evidencia.</p>}
        <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="transferVerified" type="checkbox" checked={verified} disabled={!valid}
          onChange={e=>{clear();check(e.target.checked);}}/> Comprobé la titularidad de las dos cuentas, las fechas,
          los importes y el tipo de cambio en el soporte del traspaso.
          {transit && ' Confirmo el auxiliar de tránsito y la fecha de cada póliza.'}</label>
        <Button disabled={!valid || !verified} onClick={preview}>{busy?'Verificando…':'Verificar traspaso'}</Button>
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {children}
  </div>;
}
