import {useState} from 'react';
import {Button} from '../../components/ui/Button';
import {formatAmount} from '../../shared/rebuild-comparison';
import {mxnCents,validRate} from '../../lib/rebuild-fx';
import type {MixedState} from '../../lib/rebuild-mixed-services';
import {groupedTotals,previewGroup,totalDue,validGroupChoice,type GroupChoice,type Special} from '../../lib/rebuild-mixed-payments';

const field='mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
export function ResumenPagoEspecial({group}:{group:Special}){
  return <div className="min-w-0 space-y-1 rounded bg-slate-50 p-2 wrap-anywhere">
    <p>{group.services[0]?.item.uuid} · {group.services[0]?.item.issuer}</p>
    {group.services.map(({item:i,account:a})=><p key={i.n}>Servicio {i.n} · {i.description} · {a.code} {a.name}
      {' · '}Base {i.base} MXN · IVA {i.vat} MXN ({i.vatRate} %)</p>)}
    {group.banks.map(({bank:b,mxn,rate})=><div key={b.line}>
      <p>{b.opening?'Egreso':'Reclasificación'} · {b.label} · {b.amount} {b.currency}
        {b.currency==='USD' && ' × '+rate+' = '+mxn+' MXN'}</p>
      <p>Renglón {b.line}</p>
    </div>)}
    <p>Total aplicado · {formatAmount(groupedTotals(group).paid)} MXN</p>
  </div>;
}
type Props={x:MixedState;send:(step:'prepare',reason:string,verified:boolean,choice:GroupChoice)=>void};
export function PagosServiciosMixtos({x,send}:Props){
  const [invoice,select]=useState(''),[document,attach]=useState('');
  const [services,pick]=useState<GroupChoice['special']['services']>([]);
  const [banks,choose]=useState<GroupChoice['special']['banks']>([]);
  const [reason,note]=useState(''),[verified,check]=useState(false),[confirm,ask]=useState(false);
  const choices=x.services.filter(i=>i.invoice===invoice),ref=choices[0];
  const candidates=x.paymentBanks?.filter(b=>b.bankId===ref?.bankId && b.date.slice(0,7)===ref.day.slice(0,7))??[];
  const proofs=x.documents.filter(d=>ref && d.month===Number(ref.day.slice(0,7).replace('-','')));
  const choice={invoice,document,special:{services,banks}};
  const preview=previewGroup(x,choice),valid=validGroupChoice(x,choice);
  const due=choices.reduce((v,i)=>services.some(p=>p.n===i.n)?v+totalDue(i):v,0n);
  const paid=candidates.reduce((v,b)=>{
    const p=banks.find(l=>l.line===b.line);
    return p && validRate(p.rate)?v+mxnCents(b.amount,p.rate):v;
  },0n);
  const hasUsd=candidates.some(b=>b.currency==='USD' && banks.some(p=>p.line===b.line));
  const reset=()=>{check(false);ask(false);};
  if(!x.paymentBanks || !x.services.length || x.pending || x.permission!=='prepare' || x.owner || x.blocked) return null;
  return <details className="min-w-0 space-y-2 rounded border p-2">
    <summary className="cursor-pointer font-semibold">Agrupar cargos, compartir un pago o aplicar dólares</summary>
    <p>Selecciona los cargos que completan los servicios del mismo CFDI, cuenta y mes.
      Se registran juntos en la fecha del último cargo. Si falta un pago, espera a tener todos los renglones.</p>
    <fieldset className="min-w-0 space-y-2" disabled={confirm}>
      <label className="block">CFDI mixto
        <select className={field + ' erp-select-standalone'} name="groupInvoice" value={invoice} onChange={e=>{
          select(e.target.value);pick([]);choose([]);attach('');note('');reset();
        }}>
          <option value="">Elige el comprobante</option>
          {[...new Map(x.services.map(i=>[i.invoice,i])).values()].map(i=>
            <option key={i.invoice} value={i.invoice}>{i.day} · {i.issuer} · {i.uuid}</option>)}
        </select></label>
      {ref && <>
        <p className="font-semibold">Servicios y auxiliares de gasto</p>
        {choices.map(i=>{
          const row=services.find(p=>p.n===i.n);
          return <div key={i.n} className="space-y-1">
            <label><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="groupService" value={i.n} checked={!!row}
              disabled={!row && services.length>=20} onChange={()=>{
                pick(row?services.filter(p=>p!==row):[...services,{n:i.n,expense:''}]);reset();
              }}/> {i.n} · {i.description} · {formatAmount(totalDue(i))} MXN con IVA</label>
            {row && <label className="block">Auxiliar del servicio {i.n}
              <select name={'groupExpense'+i.n} className={field + ' erp-select-standalone'} value={row.expense} onChange={e=>{
                pick(services.map(p=>p===row?{...p,expense:e.target.value}:p));reset();
              }}>
                <option value="">Elige el auxiliar</option>
                {x.accounts.map(a=><option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select></label>}
          </div>;
        })}
        <p className="font-semibold">Cargos disponibles de la misma cuenta y mes</p>
        {!candidates.length && <p>No hay egresos disponibles de esta cuenta en el mes.</p>}
        {candidates.map(b=>{
          const row=banks.find(p=>p.line===b.line);
          return <div key={b.line} className="space-y-1">
            <label><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="groupLine" value={b.line} checked={!!row}
              disabled={!row && banks.length>=20} onChange={()=>{
                choose(row?banks.filter(p=>p!==row):[...banks,{line:b.line,rate:b.currency==='USD'?b.rate??'':'1'}]);reset();
              }}/> {b.label} · {b.amount} {b.currency} · {b.line}</label>
            {row && b.currency==='USD' && <label className="block">Tipo de cambio documentado en MXN por USD
              <input name="groupRate" className={field} inputMode="decimal" value={row.rate} readOnly={!b.opening}
                onChange={e=>{choose(banks.map(p=>p===row?{...p,rate:e.target.value}:p));reset();}}/></label>}
          </div>;
        })}
        <p role="status">Servicios {formatAmount(due)} MXN · Cargos {formatAmount(paid)} MXN ·
          {paid===due?(due>0n?' Importes cuadrados':' Elige los servicios y cargos'):
            (paid>due?' Excedente ':' Faltan ')+formatAmount(paid>due?paid-due:due-paid)+' MXN'}</p>
        {paid===due && paid>0n && !valid && document && (hasUsd || banks.length+services.length>2) &&
          <p role="alert">Revisa los auxiliares y la moneda. El tipo de cambio aplicado debe conservar el saldo y coincidir con el respaldo.</p>}
        {hasUsd && <p>Adjunta el soporte que acredita el tipo de cambio. En la reconstrucción se conserva el que se usó al conciliar el banco. Si el auxiliar está en USD, agrupa sólo cargos con el mismo tipo de cambio.</p>}
        {!hasUsd && banks.length===1 && services.length===1 && <p>Para un solo servicio con un cargo en MXN usa el formulario individual.</p>}
        <label className="block">Soporte conjunto de los servicios y cargos
          <select name="groupDocument" className={field + ' erp-select-standalone'} value={document} onChange={e=>{attach(e.target.value);reset();}}>
            <option value="">Elige el respaldo del mes</option>
            {proofs.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select></label>
        {!proofs.length && <p>Registra un respaldo independiente en el expediente del mes.</p>}
        {valid && preview && <>
          <ResumenPagoEspecial group={preview}/>
          <label className="block"><input className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" type="checkbox" name="groupVerified" checked={verified}
            onChange={e=>check(e.target.checked)}/> Verifiqué todos los conceptos, cargos, auxiliares y tipos de cambio contra el soporte.</label>
          <label className="block">Fundamento de la aplicación
            <textarea className={field} name="groupReason" value={reason} onChange={e=>note(e.target.value)} maxLength={400}/></label>
          <Button disabled={!verified || reason.trim().length<12} onClick={()=>ask(true)}>Enviar grupo</Button>
        </>}
      </>}
    </fieldset>
    {confirm && valid && <div className="space-y-1">
      <p>Se enviarán {services.length} servicios y {banks.length} cargos por {formatAmount(paid)} MXN para otra autorización.</p>
      <Button onClick={()=>send('prepare',reason,verified,choice)}>Confirmar grupo</Button>
      <Button onClick={()=>ask(false)}>Volver al grupo</Button>
    </div>}
  </details>;
}
