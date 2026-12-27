import { useEffect, useRef, useState, type ReactNode } from 'react';
import {outflowAmount,outflowTotal,sameStatement,pairAmounts} from '../../lib/rebuild-bank-pair';
import { SelectorMovimiento } from './SelectorMovimiento';
import { ChangedDiary } from '../../lib/rebuild-approval';
import {TasaComision} from './ComisionTransferencia';
import { Button } from '../../components/ui/Button';
import { availableFeeOutflows, standalonePlan, type FeeOutflow } from '../../lib/rebuild-documents';
import { previewNext, type NextDiary } from '../../lib/rebuild-next';
import { approvedSupports } from '../../lib/rebuild-next-payment';
import { exactCharge, type FeeChoice, type FeeProof } from '../../lib/rebuild-payment-fee';
import type { PostingList, StandaloneChoice } from '../../lib/rebuild-posting';
import { presentMoney } from '../../shared/rebuild-comparison';
import { DetallePoliza } from './ComprobanteDiario';
import type { ProposedPayment } from './AplicacionCartera';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
type Plan=Awaited<ReturnType<typeof standalonePlan>>;
type Props={annual:PostingList;documents:readonly FeeProof[];onReady:(c?:StandaloneChoice,month?:number)=>void} |
  {opening:NextDiary;onReady:(p?:ProposedPayment)=>void;children:ReactNode};
const empty=():FeeChoice=>({amount:'',vat:'',document:''});

export function ComisionIndependiente(props:Props) {
  const [candidates,setCandidates]=useState<FeeOutflow[]>([]);
  const [selected,select]=useState('');
  const [dates,confirmDates]=useState(false);
  const [separate,setSeparate]=useState(false),[vatLine,selectVat]=useState('');
  const [fee,edit]=useState(empty), [fx,rate]=useState('');
  const [busy,working]=useState('annual' in props), [message,note]=useState('');
  const [plan,show]=useState<Plan>();
  const mounted=useRef(false);
  const annual='annual' in props?props.annual:undefined;
  useEffect(()=>{
    let active=true;
    mounted.current=true;
    if(annual) availableFeeOutflows(annual).then(rows=>{if(active)setCandidates(rows);})
      .catch(()=>{if(active) note('Verifica los permisos bancarios y actualiza el diario para consultar las salidas.');})
      .finally(()=>{if(active) working(false);});
    return ()=>{active=false;mounted.current=false;};
  },[annual]);
  const opening='opening' in props;
  const options=opening?props.opening.bankLines.filter(l=>l.amount.startsWith('-')):candidates;
  const bank=options.find(l=>l.line===selected);
  const eligible=bank && separate?options.filter(l=>sameStatement(bank,l)):[];
  const vat=eligible.find(l=>l.line===vatLine);
  const twoDates=!!bank && !!vat && bank.date!==vat.date;
  const amount=bank && outflowTotal(bank,vat);
  const currency=bank?.currency;
  const exchange=bank && ('rate' in bank?bank.rate:currency==='MXN'?'1':fx);
  const taken=opening?approvedSupports(props.opening):new Set(props.annual.history.flatMap(h=>h.step==='approve'?
    [h.document,...(h.settlement && 'fee' in h.settlement && h.settlement.fee?[h.settlement.fee.document]:[])]:[]));
  const docs=opening?props.opening.documents:props.documents;
  const supports=docs.filter(d=>d.kind==='support' && !taken.has(d.id) && d.digest!==bank?.support &&
    d.month===Number(bank?.date.slice(0,7).replace('-','')));
  const exact=(!twoDates || dates) && amount && currency && exchange && (!separate || (bank && vat &&
    pairAmounts(outflowAmount(bank),outflowAmount(vat),fee))) && exactCharge({amount,currency,rate:exchange},fee);
  const proof=supports.find(d=>d.id===fee.document);
  function clear(){props.onReady(undefined);show(undefined);note('');}
  async function preview() {
    if(!bank || !exact || !proof || !exchange || busy) return;
    const choice={standalone:true as const,line:bank.line,statement:bank.statement,version:bank.version,fee,...(vat?{vatLine:vat.line}:{}),...(twoDates?{confirmVatDate:true as const}:{})};
    clear(); working(true);
    try {
      if(opening) {
        const input={...choice,rate:exchange};
        const result=await previewNext(props.opening,input);
        if(mounted.current) props.onReady({choice:input,plan:result});
      } else if('clearing' in bank) {
        const input={...choice,clearing:bank.clearing};
        const result=await standalonePlan(props.annual,bank,input,vat && 'clearing' in vat?vat:undefined);
        if(result.settlement.fee.digest!==proof.digest) throw Error();
        if(mounted.current){show(result);props.onReady(input,result.period);}
      }
    } catch (e) {if(mounted.current) note(e instanceof ChangedDiary?e.message:'Revisa el cargo, los soportes y si ya existe una comisión contabilizada en el mes.');}
    finally {if(mounted.current) working(false);}
  }
  return <fieldset className="min-w-0 space-y-2 rounded border p-3" disabled={busy}>
    <legend className="font-medium">Comisión bancaria independiente</legend>
    <p>Usa un egreso exclusivo de comisión. Si el banco cobró el IVA por separado, identifica también el segundo renglón.
      Si el cargo incluye el pago al proveedor, usa el desglose de la transferencia.</p>
    <p>{opening?'Al aprobar se abonará el banco por el importe íntegro del cargo.':
      'El cargo ya se concilió. Al aprobar se abonará la cuenta de pagos por identificar.'} La cartera se conserva.</p>
    {busy && <p role="status">Verificando el movimiento…</p>}
    {message && <p role="alert">{message}</p>}
    {!busy && !message && !options.length && <p>No hay salidas disponibles. Revisa la versión del estado, la cuenta y las aplicaciones del diario.</p>}
    {!!options.length && <SelectorMovimiento name="standaloneLine" label="Movimiento bancario"
      placeholder="Elige el egreso de la comisión" lines={options} value={selected}
      alwaysSearch filterName="standaloneFilter" onChange={id=>{
        clear();select(id);edit(empty());rate('');setSeparate(false);selectVat('');confirmDates(false);
      }}/>}
    {bank && amount && <>
      <p className="wrap-anywhere">{bank.label} · Total {presentMoney(amount)} {currency} · Versión {bank.version}</p>
      {currency==='USD' && opening && <label className="block">Tipo de cambio · MXN por USD
        <input className={field} name="standaloneRate" value={fx} inputMode="decimal" onChange={e=>{clear();rate(e.target.value);}}/></label>}
      <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="separateVat" checked={separate}
        onChange={e=>{clear();setSeparate(e.target.checked);selectVat('');confirmDates(false);edit(empty());}}/> El banco cobró el IVA en otro renglón</label>
      {separate && <div className="space-y-1">
        <SelectorMovimiento key={bank.line} name="standaloneVatLine" label="Movimiento del IVA"
          placeholder="Elige el IVA del mismo cargo" lines={eligible} value={vatLine} onChange={id=>{
            clear();confirmDates(false);selectVat(id);
            const other=eligible.find(l=>l.line===id);
            edit({...fee,amount:outflowAmount(bank),vat:other?outflowAmount(other):''});
          }}/>
        <p>{!eligible.length?'Sin otro egreso disponible. ':''}Comprueba las referencias. Elige dos egresos de la misma cuenta, versión y moneda del estado.
          En MXN pueden corresponder a días distintos del mismo mes. En USD deben ser del mismo día y tipo de cambio.</p>
        {twoDates && <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <p>Comisión del {bank.date} · IVA del {vat.date}</p>
          <p>{opening?'Se registrarán dos pólizas, cada una en su fecha, con una sola autorización.':
            'Se aplicará el total a pagos por identificar en la fecha del último cargo. Se conservarán las dos fechas bancarias.'}</p>
          <label><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="confirmVatDate" type="checkbox" checked={dates}
            onChange={e=>{clear();confirmDates(e.target.checked);}}/> Verifiqué en el respaldo que el IVA corresponde a esta comisión.</label>
        </div>}
        {vat && <p className="wrap-anywhere">Comisión {bank.line} · IVA {vat.line} · Total {presentMoney(amount)} {currency}</p>}
      </div>}
      <TasaComision fee={fee} update={v=>{clear();edit(v);}}/>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>Comisión sin IVA · {currency}
          <input className={field} name="standaloneAmount" readOnly={separate} inputMode="decimal" value={fee.amount}
            onChange={e=>{clear();edit({...fee,amount:e.target.value});}}/></label>
        <label>{separate?'IVA del segundo renglón':'IVA del mismo renglón'} · {currency}
          <input className={field} name="standaloneVat" readOnly={separate} inputMode="decimal" value={fee.vat}
            onChange={e=>{clear();edit({...fee,vat:e.target.value});}}/></label>
      </div>
      {!separate && <p>Captura las cifras del desglose. Escribe cero solo si el respaldo lo confirma.</p>}
      {separate && vat && (!twoDates || dates) && !exact && <p role="alert">Revisa los importes, la tasa y el tipo de cambio. No se puede ajustar un renglón para cuadrarlo.</p>}
      <label className="block">Respaldo exclusivo del desglose
        <select className={field + ' erp-select-standalone'} name="standaloneDocument" value={fee.document}
          onChange={e=>{clear();edit({...fee,document:e.target.value});}}>
          <option value="">Elige el desglose de la comisión</option>
          {supports.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
        </select></label>
      {!supports.length && <p>Agrega un desglose del mes al expediente y actualiza el diario.</p>}
      {proof && !exact && !separate && <p role="status">La comisión más su IVA deben cubrir exactamente el egreso en ambas monedas.</p>}
      <Button disabled={!exact||!proof} onClick={()=>void preview()}>Vista previa de comisión</Button>
      {opening?props.children:plan && <DetallePoliza x={props.annual} d={plan} documents={props.documents}/>}
    </>}
  </fieldset>;
}
