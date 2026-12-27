import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SelectorMovimiento } from './SelectorMovimiento';
import { ChangedDiary } from '../../lib/rebuild-approval';
export {filterBank} from './SelectorMovimiento';
import { Button } from '../../components/ui/Button';
import { cents } from '../../lib/rebuild-fx';
import { previewNext, type NextDetail, type NextDiary } from '../../lib/rebuild-next';
import { approvedSupports, matchesReceipt, verifyChoice, type PaymentChoice } from '../../lib/rebuild-next-payment';
import { feeNet, type FeeChoice } from '../../lib/rebuild-payment-fee';
import { ComisionTransferencia, DesgloseComision } from './ComisionTransferencia';
import { formatAmount, presentMoney } from '../../shared/rebuild-comparison';
import { Celda, TablaEjercicio } from './TablaEjercicio';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
export type ProposedPayment={choice:PaymentChoice;plan:NextDetail};
type Props={x:NextDiary;proposal?:ProposedPayment;onChange:(p?:ProposedPayment)=>void;children:ReactNode};
type Part={invoice:string;amount:string;paid:string};
const absolute=(s:string)=>s.replace(/^-/,'');
const asMoney=(s:string)=>/^\d{1,13}(?:\.\d{1,2})?$/.test(s)?cents(s):0n;

export function CarteraApertura({x}:{x:NextDiary}) {
  if(!x.portfolio.length) return null;
  return <section className="space-y-2">
    <h4 className="font-semibold">Facturas pendientes al cierre de {x.year-1}</h4>
    <p>Las liquidadas durante {x.year} siguen visibles con saldo cero. Para aplicar un cobro o pago usa el movimiento del estado verificado en LibreCarga.</p>
    <TablaEjercicio showCount title="Cartera recibida" rows={x.portfolio}
      columns={['Factura','Cuenta','Apertura','Saldo actual','Valor en libros MXN','Última parcialidad']} row={i=>
      <tr key={i.invoice}><th scope="row">{i.folio||i.invoice} · {i.name}
        <details className="text-left"><summary className="cursor-pointer font-normal">Origen {i.sourceYear} · Libro {i.sourceVersion}</summary>
          <div className="text-xs font-normal">Factura {i.invoice} · Original {presentMoney(i.original)} {i.currency}
            {i.currency==='USD' && <p>TC histórico {i.rate} · TC al cierre {i.closingRate}</p>}
            <p>Libro {i.sourceBook} · Propuesta {i.sourcePacket} · Soporte {i.sourceSupport}</p></div></details></th>
        <Celda label="Cuenta">{i.direction==='RECIBIDO'?'Por pagar':'Por cobrar'} · {x.accounts.find(a=>a.id===i.account)?.code}</Celda>
        <Celda label="Apertura">{presentMoney(i.opening)} {i.currency}</Celda>
        <Celda label="Saldo actual">{presentMoney(i.balance)} {i.currency}</Celda>
        <Celda label="Valor en libros MXN">{presentMoney(i.bookBalance)}</Celda>
        <Celda label="Última parcialidad">{i.partial?i.partial+' · '+i.lastDate:'Sin pagos'}</Celda></tr>}/>
  </section>;
}
export function DesglosePago({x,d}:{x:NextDiary;d:NextDetail}) {
  if(d.restricted) return <p>El detalle del movimiento requiere acceso bancario.</p>;
  const p=d.payment;
  if(!p) return null;
  if(p.kind==='standalone') return <div className="wrap-anywhere space-y-2 rounded border p-3">
    <p>Comisión bancaria independiente · {p.bank.label} · Versión {p.bank.version}</p>
    {p.vatBank && <p>Movimiento del IVA · {p.vatBank.label} · {p.vatBank.line}</p>}
    <p>Egreso {presentMoney(p.paidMxn)} MXN{p.currency==='USD' && ' · TC '+p.rate} · Sin aplicación a la cartera.</p>
    <DesgloseComision fee={p.fee} documents={x.documents}/>
    <details><summary>Identificadores del estado</summary>Estado {p.bank.statement} · Movimiento {p.bank.line} · Huella {p.bank.support}</details>
  </div>;
  return <div className="wrap-anywhere space-y-2 rounded border bg-slate-50 p-3">
    <p className="font-medium">{p.incoming?'Cobro':'Pago'} · {p.bank.label} · Versión {p.bank.version}</p>
    <p>{p.rep?'REP '+p.rep.uuid+' · '+p.rep.name:p.fee?'Salida bancaria con comisión':'Pago de invoice extranjera'} · {presentMoney(p.paidMxn)} MXN
      {p.currency==='USD' && ' · TC del banco '+p.rate}</p>
    <p>Diferencia cambiaria de {x.year} · {presentMoney(p.fx)} MXN</p>
    {p.kind==='foreign' && <DesgloseComision fee={p.fee} documents={x.documents}/>}
    <TablaEjercicio showCount title="Aplicación por factura" rows={p.items}
      columns={['Factura','Saldo previo','Aplicado','Saldo restante','Valor en libros MXN','Banco MXN','Diferencia MXN']} row={i=>{
        const inv=x.portfolio.find(a=>a.invoice===i.invoice),cur=i.currency??p.currency;
        return <tr key={i.invoice}><th scope="row">{inv?.folio||i.invoice} · Parcialidad {i.partial}
          <div className="text-xs font-normal">{inv?.name} · {cur}
            {cur==='USD' && <p>TC histórico {i.historicalRate} · TC al cierre {i.bookRate}</p>}
            {i.equivalence && <p>Equivalencia {i.equivalence} MXN por USD</p>}
            {i.vat && <p>IVA {presentMoney(i.vat)} MXN · Retenido {presentMoney(i.withheldVat??'0')} MXN</p>}
            {i.decision && <p>Dictamen de origen · {i.decision}</p>}</div></th>
          <Celda label="Saldo previo">{presentMoney(i.before)} {cur}</Celda>
          <Celda label="Aplicado">{presentMoney(i.amount)} {cur}</Celda>
          <Celda label="Saldo restante">{presentMoney(i.after)} {cur}</Celda>
          <Celda label="Valor en libros MXN">{presentMoney(i.bookAmount)}</Celda>
          <Celda label="Banco MXN">{presentMoney(i.paidMxn)}</Celda>
          <Celda label="Diferencia MXN">{presentMoney(i.fx)}</Celda></tr>;
      }}/>
    <details><summary className="cursor-pointer">Identificadores del estado</summary>
      <p>Estado {p.bank.statement} · Movimiento {p.bank.line} · Huella {p.bank.support}</p></details>
  </div>;
}
export function AplicacionCartera({x,proposal,onChange,children}:Props) {
  const [id,setId]=useState(''),[rep,setRep]=useState(''),[rate,setRate]=useState('');
  const [foreign,setForeign]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [parts,setParts]=useState<Part[]>([]);
  const [fee,setFee]=useState<FeeChoice>();
  const active=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  const b=x.bankLines.find(l=>l.line===id);
  const invoices=x.portfolio.filter(i=>i.foreign && i.direction==='RECIBIDO' && cents(i.balance)>0n && b && i.lastDate<=b.date);
  const options=x.receipts.filter(r=>b && matchesReceipt(b,r));
  function reset() { setError('');onChange(); }
  function selectBank(line:string) {
    reset();setId(line);setRep('');setParts([]);setForeign(false);setFee(undefined);
    setRate(x.bankLines.find(b=>b.line===line)?.currency==='MXN'?'1':'');
  }
  function change(invoice:string,patch?:Partial<Part>) {
    reset();
    setParts(prev=>!patch?prev.filter(a=>a.invoice!==invoice):prev.some(a=>a.invoice===invoice)
      ?prev.map(a=>a.invoice===invoice?{...a,...patch}:a):[...prev,{invoice,amount:'',paid:'',...patch}]);
  }
  const allocations=parts.map(a=>invoices.find(i=>i.invoice===a.invoice)?.currency===b?.currency?{...a,paid:a.amount}:a);
  const principal=b?feeNet(absolute(b.amount),fee):null;
  const remaining=principal===null?null:principal-allocations.reduce((sum,a)=>sum+asMoney(a.paid),0n);
  let selection:PaymentChoice|undefined;
  if(b) {
    const src={line:b.line,version:b.version,statement:b.statement};
    try {selection=verifyChoice(x,foreign?{...src,rate,allocations,...(fee?{fee}:{})}:{...src,rep});}
    catch {selection=undefined;}
  }
  async function preview() {
    if(!selection || busy) return;
    reset();setBusy(true);
    try {
      const plan=await previewNext(x,selection);
      if(active.current) onChange({choice:selection,plan});
    }
    catch(e) {if(active.current) setError(e instanceof ChangedDiary?e.message:'Verifica vigencia, proveedor, saldos y tipos de cambio. Actualiza el diario si cambió el estado o el REP.');}
    finally {setBusy(false);}
  }
  const help=<details>
    <summary className="cursor-pointer">¿Por qué falta un movimiento?</summary>
    <p>Revisa en LibreCarga la cuenta, la vigencia del enlace y el estado verificado.
      Busca también aplicaciones anteriores y propuestas recibidas en LibrePaq. Una referencia que solo identifica
      la cuenta y la fecha puede dejar fuera varios movimientos del mismo día. Si falta la fecha, puede excluir toda la cuenta.
      Comprueba el vínculo original antes de registrar otro pago.</p>
  </details>;
  if(!x.bankLines.length) return <><p>No hay movimientos disponibles.</p>{help}</>;
  return <div className="min-w-0 space-y-2">
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      <SelectorMovimiento name="nextBank" label="Movimiento bancario" placeholder="Elige una línea verificada"
        filterName="filterBank" lines={x.bankLines} value={id} onChange={selectBank}/>
      {help}
      {b && cents(b.amount)<0n && <div className="flex flex-wrap gap-3">
        <label><input type="radio" name="nextSource" value="rep" checked={!foreign} onChange={()=>{reset();setForeign(false);}}/> REP nacional</label>
        <label><input type="radio" name="nextSource" value="foreign" checked={foreign} onChange={()=>{reset();setForeign(true);}}/> Invoice extranjera</label>
      </div>}
      {b && (!foreign?<><label className="block">Complemento de pago
        <select name="nextRep" className={field + ' erp-select-standalone'} value={rep} onChange={e=>{reset();setRep(e.target.value);}}>
          <option value="">Selecciona un REP vigente</option>
          {options.map(r=><option key={r.id} value={r.id}>{r.folio} · {r.name} · {r.uuid}</option>)}
        </select></label>
        {!options.length && <p>Sin REP compatible. Revisa fecha de pago, sentido, importe, moneda y parcialidades.</p>}</>:<>
        <p>Elige facturas de un solo proveedor. Si las monedas difieren indica el importe de cada una en ambas monedas según el soporte.</p>
        <ComisionTransferencia fee={fee} documents={x.documents} amount={absolute(b.amount)} used={approvedSupports(x)}
          date={b.date} currency={b.currency} update={value=>{reset();setFee(value);}}/>
        {b.currency==='USD' && <label className="block">Tipo de cambio del banco
          <input className={field} inputMode="decimal" name="nextRateBank" value={rate}
            onChange={e=>{reset();setRate(e.target.value);}}/></label>}
        {!invoices.length && <p>Sin invoices pendientes para la fecha del pago.</p>}
        {invoices.map(i=>{
          const part=parts.find(a=>a.invoice===i.invoice),folio=i.folio||i.invoice;
          return <div key={i.invoice} className="space-y-1 rounded border p-2">
            <label className="wrap-anywhere"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" value={i.invoice} checked={!!part}
              onChange={e=>change(i.invoice,e.target.checked?{amount:i.balance}:undefined)}/> {folio} · {i.name} · {i.balance} {i.currency}</label>
            {part && <div className="grid gap-2 sm:grid-cols-2">
              <label>Importe de factura {folio} · {i.currency}
                <input name={'nextAmountInvoice-'+i.invoice} className={field} value={part.amount} inputMode="decimal"
                  onChange={e=>change(i.invoice,{amount:e.target.value})}/></label>
              {i.currency!==b.currency && <label>Importe del banco {folio} · {b.currency}
                <input name={'nextPaidInvoice-'+i.invoice} className={field} value={part.paid} inputMode="decimal"
                  onChange={e=>change(i.invoice,{paid:e.target.value})}/></label>}
            </div>}
          </div>;
        })}
        {remaining!==null && <p role="status">Por distribuir · {formatAmount(remaining)} {b.currency}</p>}
      </>)}
      <Button disabled={!selection} onClick={()=>void preview()}>Revisar aplicación</Button>
    </fieldset>
    {busy && <p role="status">Verificando saldos y comprobantes…</p>}
    {error && <p role="alert">{error}</p>}
    {proposal && children}
  </div>;
}
