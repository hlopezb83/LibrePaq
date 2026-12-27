import { useState } from 'react';
import { bankProjection } from '../../lib/rebuild-bank-valuation';
import { ValuacionBancos } from './ValuacionBancos';
import { ReembolsoApertura, refundLabel, hasRefunds } from './ReembolsoApertura';
import { TraspasoAnual, hasYearTransfer } from './TraspasoAnual';
import { TraspasoApertura } from './TraspasoApertura';
import { mandateAccounts } from '../../lib/rebuild-mandate-input';
import { EncargosApertura, mandateLabel } from './EncargosApertura';
import { Movimientos } from './MovimientosApertura';
import { Button } from '../../components/ui/Button';
import { entryTotals, nextSteps, type NextCommand,
  type NextDetail, type NextDiary, type NextStep } from '../../lib/rebuild-next';
import { AplicacionCartera, type ProposedPayment } from './AplicacionCartera';
import { approvedSupports, eligibleTransferSupport } from '../../lib/rebuild-next-payment';
import { ComisionIndependiente } from './ComisionIndependiente';

import { Partidas, line } from './PartidasApertura';

const steps={prepare:'Preparar propuesta',review:'Revisar para el titular',approve:'Autorizar operación',reject:'Devolver propuesta'};
export const kindText={entry:'Ajuste de diario',close:'Cierre y apertura siguiente'};
const paymentLabel='Aplicar cobro o pago de la apertura';
const correctionLabel='Reclasificar IVA de comisión cancelada';
const yearTransferLabel='Traspaso entre ejercicios';
const transferLabel='Traspaso entre cuentas propias';
const feeLabel='Comisión bancaria independiente';
export function entryLabel(d?:NextDetail|null) {
  if(d?.adjustSat) return correctionLabel;
  if(d?.manifest) return mandateLabel;
  if(d?.restricted) return 'Movimiento bancario';
  if(d?.payment?.kind==='refund') return refundLabel;
  if(d?.payment?.yearTransfer) return yearTransferLabel;
  if(d?.payment?.kind==='transfer') return transferLabel;
  if(d?.payment?.kind==='standalone') return feeLabel;
  return d?.payment?'Aplicación de cartera':kindText.entry;
}
const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';

export function Accion({x,send}:{x:NextDiary;send:(cmd:NextCommand)=>void}) {
  const allowed=nextSteps(x);
  const [kind,setKind]=useState(x.satOnly?'correction':'entry');
  const [observation,setObservation]=useState('');
  const correction=x.satOnly && kind==='correction';
  const option=x.satOptions?.find(o=>o.adjustSat.observation===observation);
  const [rate,setRate]=useState('');
  const [checked,setChecked]=useState(false);
  const [proposal,setProposal]=useState<ProposedPayment>();
  const [plan,setPlan]=useState<NextDetail>();
  const mandates=kind==='mandates';
  const reviewing=!!x.pending?.detail.manifest;
  const independent=kind==='standalone';
  const annual=kind==='yearTransfer',transfer=kind==='transfer'||annual,refund=kind==='refund';
  const close=kind==='close',pay=kind==='payment'||independent||transfer||refund;
  const [lines,setLines]=useState([line('debit'),line('credit')]);
  const [date,setDate]=useState('');
  const [adjust,setAdjust]=useState(false);
  const [reason,setReason]=useState('');
  const [doc,setDoc]=useState('');
  const [choice,setChoice]=useState<NextCommand>();
  if(!allowed.length) return null;
  const preparing=allowed.includes('prepare');
  const reviewLabel=x.pending?.kind==='close'?kindText.close:entryLabel(x.pending?.detail);
  const operation=correction?correctionLabel:mandates?mandateLabel:annual?yearTransferLabel:transfer?transferLabel:
    refund?refundLabel:independent?feeLabel:pay?paymentLabel:kindText[close?'close':'entry'];
  const month=correction?Number(date.slice(5,7)):close?12:pay?proposal?.plan.period:undefined;
  const valuation=close && !!x.fxBalances?.length;
  const reserved=approvedSupports(x,!transfer && !refund && !valuation && !correction);
  const documents=x.documents.filter(d=>!x.manifests?.includes(d.id) && eligibleTransferSupport(proposal?.plan,d.digest) && !reserved.has(d.id) && d.id!==proposal?.plan.payment?.fee?.document &&
    (month===undefined||d.month===x.year*100+month));
  const valid=reason.trim().length>=12 && (!preparing || (mandates?!!plan?.manifest:documents.some(d=>d.id===doc) &&
    (correction?!!option && date.startsWith(x.year+'-'):pay?!!proposal:close?(!valuation || (checked && !!bankProjection(x.fxBalances!,rate))):(date.startsWith(x.year+'-') && entryTotals(x,lines)?.valid))));
  function choose(step:NextStep) {
    const base={request:crypto.randomUUID(),reason};
    if(step!=='prepare') return setChoice({...base,step,...(step==='approve' && (reviewing || x.pending?.detail.adjustSat) && checked?{verified:true as const}:{})});
    if(correction) return setChoice({...base,step,kind:'entry',document:doc,adjustSat:observation,date});
    if(mandates && plan?.manifest) return setChoice({...base,step,kind:'entry',document:plan.manifest,manifest:plan.manifest,plan});
    if(close) return setChoice({...base,step,kind:'close',document:doc,...(valuation?{bankFx:{rate,checked:true as const}}:{})});
    if(pay && proposal) return setChoice({...base,step,kind:'entry',document:doc,...proposal});
    setChoice({...base,step,kind:'entry',date,period:adjust?13:Number(date.slice(5,7)),document:doc,lines});
  }
  return <div className="space-y-2">
    <fieldset disabled={!!choice} className="min-w-0 space-y-2">
      {preparing && <>
        {correction?<div className="space-y-2">
          <h4 className="font-semibold">{correctionLabel}</h4>
          <label>CFDI del ejercicio anterior
            <select className={field + ' erp-select-standalone'} name="satCorrection" value={observation} onChange={e=>{setObservation(e.target.value);setDoc('');}}>
              <option value="">Selecciona el comprobante</option>
              {x.satOptions?.map(({adjustSat:a})=><option key={a.observation} value={a.observation}>{a.uuid} · IVA {a.amount} MXN</option>)}
            </select>
          </label>
          <label>Fecha del ajuste en el ejercicio abierto
            <input name="satDate" type="date" className={field} value={date} min={x.year+'-01-01'} max={x.year+'-12-31'}
              onChange={e=>{setDate(e.target.value);setDoc('');}}/>
          </label>
          {option && date && <Movimientos x={x} d={{...option,date,period:month!}}/>}
        </div>:<>
        <label className="block">Operación del ejercicio
          <select name="nextKind" className={field + ' erp-select-standalone'} value={kind} onChange={e=>{setKind(e.target.value);setPlan(undefined);setRate('');setChecked(false);setProposal(undefined);setDoc('');setReason('');}}>
            <option value="entry">{kindText.entry}</option>
            {x.bankLines.some(l=>l.amount.startsWith('-')) && <option value="standalone">{feeLabel}</option>}
            {x.bankLines.some(l=>l.amount.startsWith('-')) && x.bankLines.some(l=>!l.amount.startsWith('-')) &&
              <option value="transfer">{transferLabel}</option>}
            {hasYearTransfer(x) && <option value="yearTransfer">{yearTransferLabel}</option>}
            {hasRefunds(x) && <option value="refund">{refundLabel}</option>}
            {x.portfolio.some(i=>i.balance.match(/[1-9]/)) && <option value="payment">{paymentLabel}</option>}
            {(!!x.manifests?.length || (!!x.capturable?.length && mandateAccounts(x).length>0)) && <option value="mandates">{mandateLabel}</option>}
            <option disabled={x.closeBlocked} value="close">{kindText.close}</option>
          </select>
        </label>
        {mandates?<EncargosApertura x={x} plan={plan} onChange={setPlan}/>:refund?<ReembolsoApertura opening={x} onReady={p=>{setProposal(p);setDoc('');}}>
          {proposal && <Movimientos x={x} d={proposal.plan}/>}
        </ReembolsoApertura>:annual?<TraspasoAnual opening={x} onReady={p=>{setProposal(p);setDoc('');}}>
          {proposal && <Movimientos x={x} d={proposal.plan}/>}
        </TraspasoAnual>:transfer?<TraspasoApertura opening={x} onReady={p=>{setProposal(p);setDoc('');}}>
          {proposal && <Movimientos x={x} d={proposal.plan}/>}
        </TraspasoApertura>:independent?<ComisionIndependiente opening={x} onReady={(p?:ProposedPayment)=>{setProposal(p);setDoc('');}}>
          {proposal && <Movimientos x={x} d={proposal.plan}/>}
        </ComisionIndependiente>:pay?<AplicacionCartera x={x} proposal={proposal} onChange={p=>{setProposal(p);setDoc('');}}>
          {proposal && <Movimientos x={x} d={proposal.plan}/>}
        </AplicacionCartera>:close?<p>El contador revisa el cierre. Al aprobarlo el titular se cancelan los resultados en el periodo 13,
          se protege {x.year} y se abre {x.year+1} con permisos independientes.</p>:<>
          <label className="block">Fecha
            <input name="nextDate" type="date" className={field} value={date} min={x.year+'-01-01'} max={x.year+'-12-31'}
              onChange={e=>{setDate(e.target.value);setAdjust(false);}}/>
          </label>
          {date===x.year+'-12-31' && <label className="block">
            <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="nextAdjustment" type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/> Ajuste de periodo 13
          </label>}
          <Partidas x={x} lines={lines} update={setLines}/>
        </>}
        </>}
        {!mandates && (!pay || proposal) && <><label className="block">Soporte del expediente {close && 'de diciembre'}{pay && 'del mes del pago'}
          <select className={field + ' erp-select-standalone'} name="nextDocument" value={doc} onChange={e=>{setDoc(e.target.value);setChecked(false);}}>
            <option value="">Selecciona un soporte</option>
            {documents.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        {valuation && <ValuacionBancos x={x} rate={rate} checked={checked}
          onRate={v=>{setRate(v);setChecked(false);}} onCheck={setChecked}/>}
        {!documents.length && <p>Agrega el soporte fiscal del periodo y después actualiza el diario.</p>}</>}
      </>}
      {x.pending?.detail.adjustSat && allowed.includes('approve') && <label className="block">
        <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="satVerified" type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        {' '}Verifiqué la cancelación definitiva, el dictamen original, el soporte del ajuste y sus partidas. Queda pendiente la resolución fiscal.
      </label>}
      {reviewing && allowed.includes('approve') && <label className="block">
        <input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" name="mandateVerified" type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        {' '}Verifiqué cada instrucción, su soporte y el tratamiento contable y fiscal de los fondos de terceros.
      </label>}
      <label className="block">Concepto o motivo de la decisión
        <textarea className={field} name="nextReason" maxLength={400} value={reason}
          placeholder="De 12 a 400 caracteres" onChange={e=>setReason(e.target.value)}/>
      </label>
    </fieldset>
    {choice?<div className="space-y-2 rounded bg-blue-50 p-3">
      <p>{steps[choice.step]} · {preparing?operation:reviewLabel} · {x.year} · Revisión {x.revision}</p>
      <Button onClick={()=>setChoice(undefined)}>Volver</Button>{' '}
      <Button variant="primary" onClick={()=>send(choice)}>Confirmar en el diario de prueba</Button>
    </div>:<div className="flex flex-wrap gap-2">
      {allowed.map(s=><Button key={s} disabled={!valid || (!!(reviewing || x.pending?.detail.adjustSat) && s==='approve' && !checked)} onClick={()=>choose(s)}>{correction && preparing?'Enviar ajuste a revisión':mandates?'Enviar encargos a revisión':refund?'Enviar reembolso a revisión':transfer?'Enviar traspaso a revisión':independent?'Enviar comisión a revisión':pay?'Enviar aplicación a revisión':steps[s]}</Button>)}
    </div>}
  </div>;
}
