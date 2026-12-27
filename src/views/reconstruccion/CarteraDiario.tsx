import { useEffect,useRef,useState } from 'react';
import { Button } from '../../components/ui/Button';
import type { PortfolioChoice,PostingList } from '../../lib/rebuild-posting';
import { availableTransfers,openInvoices,payForeign,valuePortfolio,type Invoice,type Transfer } from '../../lib/rebuild-documents';
import { validRate,cents } from '../../lib/rebuild-fx';
import { presentMoney } from '../../shared/rebuild-comparison';
import { DetallePoliza } from './ComprobanteDiario';
import { checkFeeSplit, decimalAmount, feeNet, type FeeChoice, type FeeProof } from '../../lib/rebuild-payment-fee';
import { ComisionTransferencia } from './ComisionTransferencia';

type Detail=NonNullable<PostingList['pending']>['detail'];
const field='mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
type Props={x:PostingList;valuation:boolean;documents:readonly FeeProof[];onReady:(choice?:PortfolioChoice)=>void};

export function CarteraDiario({x,valuation,documents,onReady}:Props) {
  const [search,setSearch]=useState('');
  const [page,setPage]=useState<{items:Invoice[];offset:number}>();
  const [invoice,setInvoice]=useState<Invoice>();
  const [options,setOptions]=useState<Transfer[]>();
  const [transfer,setTransfer]=useState<Transfer>();
  const [amount,setAmount]=useState('');
  const [fee,setFee]=useState<FeeChoice>();
  const [detail,setDetail]=useState<Detail>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const seq=useRef(0);
  useEffect(()=>()=>{seq.current++;},[]);
  function reset(){
    setDetail(undefined);setError(false);onReady();
  }
  function clear(){
    reset();setFee(undefined);setAmount('');setOptions(undefined);setInvoice(undefined);setTransfer(undefined);
  }
  async function run(action:number|Invoice|'calculate'){
    const ticket=++seq.current;
    setBusy(true);reset();
    try {
      if(typeof action==='number'){
        clear();setPage(undefined);
        const items=await openInvoices(x,search.trim(),action);
        if(seq.current===ticket) setPage({items,offset:action});
      } else if(action!=='calculate'){
        clear();setInvoice(action);
        const data=await availableTransfers(x,action);
        if(seq.current===ticket) setOptions(data);
      } else {
        const result=valuation?await valuePortfolio(x,amount):
          invoice && transfer && await payForeign(x,invoice,transfer,amount,fee);
        if(seq.current===ticket && result){setDetail(result.plan);onReady(result.choice);}
      }
    } catch {if(ticket===seq.current) setError(true);}
    finally {if(ticket===seq.current) setBusy(false);}
  }
  const same=transfer && invoice?.currency===transfer.currency;
  const taken=new Set(x.history.flatMap(h=>h.step==='approve'?[h.document,...(h.settlement && 'fee' in h.settlement &&
    h.settlement.fee?[h.settlement.fee.document]:[])]:[]));
  const amountValid=!!(invoice && /^\d{1,13}(?:\.\d{1,2})?$/.test(amount) &&
    cents(amount)>0n && cents(amount)<=cents(invoice.balance));
  const ready=valuation?validRate(amount):!!(transfer && amountValid && (!fee || checkFeeSplit({
      amount:transfer.nominal,currency:transfer.currency,rate:transfer.rate},fee)));
  return <fieldset className="min-w-0 space-y-2 wrap-anywhere" disabled={busy}>
    {valuation?<><legend>Valuación de cartera en USD · 31 de diciembre de {x.year}</legend>
      <p>Verifica el tipo de cambio y adjunta su respaldo de diciembre. Se calculará el ajuste por factura en pesos.</p>
      <label>Tipo de cambio al cierre · MXN por USD
        <input name="valuationRate" inputMode="decimal" className={field} value={amount}
          onChange={e=>{reset();setAmount(e.target.value);}}/></label></>:<>
      <legend>Invoices extranjeras contabilizadas con saldo</legend>
      <label>Folio, identificador o proveedor
        <input className={field} name="invoiceSearch" maxLength={100} value={search}
          onChange={e=>{clear();setPage(undefined);setSearch(e.target.value);}}/></label>
      <Button onClick={()=>void run(0)}>Buscar invoices pendientes de pago</Button>
      {page && <>
        {!page.items.length && <p role="status">Sin invoices con saldo. Verifica primero el registro de la factura a crédito.</p>}
        {page.items.slice(0,25).map(i=><label key={i.id} className="block border-b py-1">
          <input type="radio" name="invoiceOpen" value={i.id} checked={invoice?.id===i.id}
            onChange={()=>void run(i)}/> {i.name} · {i.folio} · {i.date} · Saldo {presentMoney(i.balance)} {i.currency} · {i.uuid}
        </label>)}
        {page.offset>0 && <Button onClick={()=>void run(page.offset-25)}>Anteriores</Button>}
        {page.items.length>25 && <Button onClick={()=>void run(page.offset+25)}>Siguientes</Button>}
      </>}
      {options && !options.length && <p role="status">Sin salidas elegibles. Comprueba el soporte, el estado vigente y la cuenta de pagos por identificar.</p>}
      {!!options?.length && <label className="block">Transferencia conciliada
        <select name="foreignTransfer" className={field + ' erp-select-standalone'} value={transfer?.line??''}
          onChange={e=>{
            const selected=options.find(t=>t.line===e.target.value);
            reset();setFee(undefined);setTransfer(selected);setAmount(selected && selected.currency===invoice?.currency?selected.nominal:'');
          }}>
          <option value="">Selecciona una salida</option>
          {options.map(o=><option key={o.line} value={o.line}>{o.label}</option>)}
        </select></label>}
      {transfer && invoice && <>
        <p>Comprueba en el soporte el beneficiario y el desglose. El importe para el proveedor se aplicará a una sola invoice.</p>
        <ComisionTransferencia fee={fee} documents={documents} amount={transfer.nominal} currency={transfer.currency}
          date={transfer.date} used={taken} update={next=>{
            reset();setFee(next);
            if(same) {
              const net=feeNet(transfer.nominal,next);
              setAmount(net===null?'':decimalAmount(net));
            }
          }}/>
        <label>Importe que liquida la transferencia en {invoice.currency}
          <input name="foreignApplied" inputMode="decimal" readOnly={!!same} className={field} value={amount}
            onChange={e=>{reset();setAmount(e.target.value);}}/></label>
        {amount && !amountValid && <p role="alert">Comprueba que el importe sea positivo y que no exceda el saldo.</p>}
      </>}
    </>}
    {busy && <p role="status">Comprobando saldos y evidencia…</p>}
    {error && <p role="alert">{valuation?'Verifica el tipo de cambio y las cuentas de pérdida o utilidad cambiaria.':
      'Verifica la invoice, la transferencia, el desglose y su equivalencia. Actualiza el diario antes de reintentar.'}</p>}
    {(valuation||transfer) && <Button disabled={!ready || !!detail} onClick={()=>void run('calculate')}>
      {valuation?'Calcular valuación':'Calcular pago de invoice'}</Button>}
    {detail && <DetallePoliza x={x} d={detail} documents={documents}/>}
  </fieldset>;
}
