import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { canPost, postingSteps, type JournalLine, type PostingCommand,
  type PostingKind, type PostingList, type PostingStep } from '../../lib/rebuild-posting';
import type { DocumentChoice,PortfolioChoice } from '../../lib/rebuild-posting';
import { CarteraDiario } from './CarteraDiario';
import { ComisionIndependiente } from './ComisionIndependiente';
import { reservedFeeAccount } from '../../lib/rebuild-payment-fee';
import { ComprobanteDiario } from './ComprobanteDiario';
import { mxnCents } from '../../lib/rebuild-fx';


export const labels={entry:'Póliza de diario',close:'Cierre contable y apertura siguiente',recover:'Recuperación en C'};
const actions={prepare:'Preparar propuesta',review:'Validar para el titular',approve:'Aprobar operación',reject:'Devolver propuesta'};
const field='mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const empty=()=>({account:'',debit:'0',credit:'0'});

function Partidas({x,lines,update,rate}:{x:PostingList;lines:JournalLine[];update:(rows:JournalLine[])=>void;rate?:string}) {
  const valid=canPost(lines,x,rate);
  const total=valid && rate ? lines.reduce((sum,l)=>sum+mxnCents(l.debit,rate),0n):0n;
  const change=(i:number,patch:Partial<JournalLine>)=>update(lines.map((l,j)=>i===j?{...l,...patch}:l));
  return <div className="space-y-2">
    <p>Elige auxiliares distintos en {rate===undefined?'MXN':'USD'}. Los movimientos de banco requieren conciliación.</p>
    {lines.map((l,i)=><div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
      <label className="min-w-0">Cuenta {i+1}
        <select name={'postAccount'+i} className={field + ' erp-select-standalone'} value={l.account} onChange={e=>change(i,{account:e.target.value})}>
          <option value="">Selecciona una cuenta</option>
          {x.accounts.filter(a=>!reservedFeeAccount(a) && (rate===undefined?a.selectable:a.currency==='USD' && a.bank===false))
            .map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
        </select></label>
      <label>Cargo <input className={field} inputMode="decimal" name={'postDebit'+i} value={l.debit}
        onChange={e=>change(i,{debit:e.target.value})}/></label>
      <label>Abono <input className={field} inputMode="decimal" name={'postCredit'+i} value={l.credit}
        onChange={e=>change(i,{credit:e.target.value})}/></label>
      {lines.length>2 && <Button onClick={()=>update(lines.filter((_,j)=>j!==i))}>Quitar {i+1}</Button>}
    </div>)}
    <Button disabled={lines.length>=100} onClick={()=>update([...lines,empty()])}>Agregar partida</Button>
    {!valid && <p role="status">Revisa que cada partida tenga solo cargo o abono y que los totales coincidan{rate!==undefined?' en dólares y en pesos tras el redondeo':''}.</p>}
    {total>0n && <p>Cargos y abonos · {String(total/100n)}.{String(total%100n).padStart(2,'0')} MXN por lado</p>}
  </div>;
}

export function Decision({w,x,onConfirm}:{w:RebuildWorkspace;x:PostingList;onConfirm:(cmd:PostingCommand)=>void}) {
  const steps=postingSteps(x);
  const [mode,setMode]=useState<PostingKind|'auto'|'usd'|'foreign'|'valuation'|'standalone'>(x.valued?'close':'entry');
  const [fx,setFx]=useState('');
  const [automatic,setAutomatic]=useState<DocumentChoice|PortfolioChoice>();
  const [feeMonth,setFeeMonth]=useState<number>();
  const calculate=mode==='standalone'||mode==='auto'||mode==='foreign'||mode==='valuation';
  const kind=calculate||mode==='usd'?'entry':mode;
  const rate=mode==='usd'?fx:undefined;
  const [doc,setDoc]=useState('');
  const [reason,setReason]=useState('');
  const [date,setDate]=useState('');
  const [adjust,setAdjust]=useState(false);
  const [lines,setLines]=useState<JournalLine[]>([empty(),empty()]);
  const [choice,setChoice]=useState<PostingCommand>();
  if(!steps.length) return null;
  const prepare=steps.includes('prepare');
  const december=kind!=='entry'||mode==='valuation';
  const reserved=new Set(x.history.flatMap(h=>h.step==='approve' && h.settlement && 'fee' in h.settlement && h.settlement.fee?
    [h.settlement.fee.document]:[]));
  if(automatic && 'fee' in automatic && automatic.fee) reserved.add(automatic.fee.document);
  const docs=w.documents.filter(d=>!reserved.has(d.id) && d.kind==='support' && Math.floor(d.month/100)===w.year && (!december||d.month===w.year*100+12) &&
    (mode!=='standalone'||feeMonth===undefined||d.month===w.year*100+feeMonth));
  const valid=reason.trim().length>=12 && (!prepare || (docs.some(d=>d.id===doc) && (kind!=='entry' ? !x.taxAlerts?.length && !(kind==='close'&&x.valuationDue) :
    calculate ? !!automatic : date.startsWith(w.year+'-') && canPost(lines,x,rate))));
  function select(step:PostingStep) {
    const common={request:crypto.randomUUID(),reason};
    if(step!=='prepare') return setChoice({...common,step});
    if(kind!=='entry') return setChoice({...common,step,kind,document:doc});
    if(calculate) return automatic && setChoice({...common,step,kind,document:doc,choice:automatic});
    setChoice({...common,step,kind,document:doc,date,period:adjust?13:Number(date.slice(5,7)),lines,rate});
  }
  return <div className="space-y-3">
    <fieldset disabled={!!choice} className="min-w-0 space-y-3">
      {prepare && <>
        <label className="block">Operación
          <select name="postKind" className={field + ' erp-select-standalone'} value={mode} onChange={e=>{
            setMode(e.target.value as typeof mode);setDoc('');setAutomatic(undefined);setFeeMonth(undefined);setFx('');setDate('');
            setAdjust(false);setLines([empty(),empty()]);setReason('');
          }}>
            {!x.valued && <><option value="entry">{labels.entry}</option>
            <option value="auto">Póliza automática · Factura, nota o complemento de pago</option>
            <option value="standalone">Comisión bancaria independiente</option>
            <option value="foreign">Pago de invoice extranjera a crédito</option>
            <option value="usd">Póliza de diario en USD</option>
            {x.valuationDue && <option value="valuation" disabled={!!x.valuationIssue||!!x.taxAlerts?.length}>Valuación anual de cartera en USD</option>}</>}
            {x.recoverable && <option disabled={!!x.taxAlerts?.length} value="recover">{labels.recover}</option>}
            <option disabled={!!x.taxAlerts?.length||!!x.valuationDue} value="close">{labels.close}</option>
          </select></label>
        {mode==='standalone' ? <ComisionIndependiente annual={x} documents={w.documents} onReady={(v,month)=>{
          setAutomatic(v);setFeeMonth(month);setDoc('');
        }}/> : mode==='auto' ? <ComprobanteDiario x={x} onReady={setAutomatic}/> : mode==='foreign'||mode==='valuation' ?
          <CarteraDiario key={mode} x={x} documents={w.documents} valuation={mode==='valuation'} onReady={setAutomatic}/> : kind==='entry' ? <>
          <label className="block">Fecha de la póliza
            <input name="postDate" className={field} type="date" min={w.year+'-01-01'} max={w.year+'-12-31'}
              value={date} onChange={e=>{setDate(e.target.value);setAdjust(false);}}/></label>
          {date===w.year+'-12-31' && <label><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="postAdjust" type="checkbox" checked={adjust}
            onChange={e=>setAdjust(e.target.checked)}/> Ajuste del periodo 13</label>}
          {mode==='usd' && <label>Tipo de cambio · MXN por USD
            <input name="postRate" className={field} inputMode="decimal" value={fx} onChange={e=>setFx(e.target.value)}/></label>}
          <Partidas x={x} lines={lines} update={setLines} rate={rate}/>
        </> : <p>{kind==='close' ? 'Al aprobar, se saldarán las cuentas de resultados y se generará la apertura de '+
          (w.year+1)+'. El libro quedará cerrado para ajustes. No se enviarán declaraciones.' :
          'El titular podrá activar C tras la revisión independiente de los movimientos posteriores a B.'}</p>}
        <label className="block">Soporte del expediente {mode==='standalone' && 'del mes, distinto del desglose'}{december && 'de diciembre'}
          <select className={field + ' erp-select-standalone'} name="postDocument" value={doc} onChange={e=>setDoc(e.target.value)}>
            <option value="">Selecciona un soporte</option>
            {docs.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select></label>
      </>}
      <label className="block">Concepto o motivo de la decisión
        <textarea className={field} name="postReason" maxLength={400} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    </fieldset>
    {choice ? <div className="space-y-2 rounded bg-indigo-50 p-3">
      <p>{actions[choice.step]} · {labels[x.pending?.kind??kind]} · {w.year} · Libro {x.kind} · Revisión {x.revision}</p>
      <Button onClick={()=>setChoice(undefined)}>Volver</Button>{' '}
      <Button variant="primary" onClick={()=>onConfirm(choice)}>Confirmar en el diario de prueba</Button>
    </div> : <div className="flex flex-wrap gap-2">{steps.map(step=>
      <Button key={step} disabled={!valid} onClick={()=>select(step)}>{actions[step]}</Button>)}</div>}
  </div>;
}
