import { validFeeRate, feeNet, type FeeDetail, type FeeChoice, type FeeProof } from '../../lib/rebuild-payment-fee';
import { formatAmount, presentMoney } from '../../shared/rebuild-comparison';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
type Props={fee?:FeeChoice;update:(value?:FeeChoice)=>void;documents:readonly FeeProof[];
  amount:string;currency:string;date:string;used?:Set<string>};
export function TasaComision({fee,update}:{fee:FeeChoice;update:(value:FeeChoice)=>void}) {
  return <>
    <label className="block">Tasa de IVA según el comprobante
      <select name="feeVatRate" className={field + ' erp-select-standalone'} value={fee.vatRate??''}
        onChange={e=>{
          const next={...fee};
          if(e.target.value==='8') next.vatRate='8';
          else delete next.vatRate;
          update(next);
        }}>
        <option value="">16 % o sin IVA documentado</option>
        <option value="8">8 %</option>
      </select>
    </label>
    {fee.vatRate==='8' && <p>El IVA al 8 % se registra en 119-01-008 hasta el dictamen.</p>}
    {fee.amount && fee.vat && !validFeeRate(fee) && <p role="alert">Revisa la base, el IVA y la tasa del comprobante.</p>}
  </>;
}
export function ComisionTransferencia({fee,update,documents,amount,currency,date,used}:Props) {
  const month=Number(date.slice(0,7).replace('-',''));
  const supports=documents.filter(d=>d.month===month && d.kind==='support' && !used?.has(d.id));
  const net=feeNet(amount,fee);
  return <fieldset className="min-w-0 space-y-2 rounded border bg-slate-50 p-3">
    <legend className="font-medium">Desglose de la salida · {presentMoney(amount)} {currency}</legend>
    <p>Si el banco incluyó su comisión en este mismo cargo, sepárala antes de distribuir el pago.
      Si aparece en otro renglón, concíliala por separado.</p>
    <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="feeIncluded" checked={!!fee}
      onChange={e=>update(e.target.checked?{amount:'',vat:'',document:''}:undefined)}/> El cargo incluye comisión bancaria</label>
    {fee && <>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>Comisión sin IVA · {currency}
          <input className={field} name="feeAmount" inputMode="decimal" value={fee.amount}
            onChange={e=>update({...fee,amount:e.target.value})}/></label>
        <label>IVA de la comisión · {currency}
          <input className={field} name="feeVat" inputMode="decimal" value={fee.vat}
            onChange={e=>update({...fee,vat:e.target.value})}/></label>
      </div>
      <TasaComision fee={fee} update={update}/>
      <p>Captura las cifras del comprobante. Indica cero solo si consta que no hubo IVA.</p>
      <label className="block">Respaldo de la comisión del mes
        <select name="feeDocument" className={field + ' erp-select-standalone'} value={fee.document} onChange={e=>update({...fee,document:e.target.value})}>
          <option value="">Elige el desglose de la comisión</option>
          {supports.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
        </select></label>
      <p>Usa un soporte exclusivo, distinto del estado y del comprobante del pago.
        La comisión queda pendiente de revisión fiscal y bloquea el cierre en el piloto.</p>
      {!supports.length && <p role="alert">Agrega el soporte en el expediente fiscal del mes y actualiza el diario.</p>}
      <p role="status" className="font-semibold">{net!==null?'Importe para el proveedor · '+formatAmount(net)+' '+currency:
        'Revisa la comisión y su IVA. Debe quedar un importe positivo para el proveedor.'}</p>
    </>}
  </fieldset>;
}
export function DesgloseComision({fee,documents}:{fee?:FeeDetail;documents?:readonly {id:string;label:string}[]}) {
  if(!fee) return <p className="rounded border p-2">El pago asigna toda la salida al proveedor.
    Comprueba que el cargo no incluya una comisión bancaria. Si la incluye, sepárala antes de aprobar
    para que no altere la diferencia cambiaria.</p>;
  return <div className="wrap-anywhere space-y-1 rounded border p-2">
    <p className="font-medium">Comisión bancaria · {presentMoney(fee.amount)} {fee.currency}
      {fee.currency==='USD' && ' · '+presentMoney(fee.amountMxn)+' MXN'}</p>
    <p>IVA pendiente de revisión{fee.vatRate==='8' && ' al 8 % · 119-01-008'} · {presentMoney(fee.vat)} {fee.currency}
      {fee.currency==='USD' && ' · '+presentMoney(fee.vatMxn)+' MXN'}</p>
    {/[1-9]/.test(fee.principal) && <p>Importe para el proveedor · {presentMoney(fee.principal)} {fee.currency}
      {fee.currency==='USD' && ' · '+presentMoney(fee.principalMxn)+' MXN'}</p>}
    <p>Respaldo de la comisión · {documents?.find(d=>d.id===fee.document)?.label??fee.document}</p>
    <p>El IVA quedó pendiente de dictamen al registrar la comisión. Consulta la decisión actual en Dictamen de IVA de comisiones.</p>
  </div>;
}
