import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { groupAmounts, presentMoney } from '../../shared/rebuild-comparison';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { confirmUnapply, listUnapply, type UnapplyAction, type UnapplyPlan, type UnapplyReport } from '../../lib/rebuild-unapply';

type Props={workspace:RebuildWorkspace;busy:boolean;refresh:()=>Promise<void>};
type Choice={details:UnapplyPlan} & ({action:'prepare'} | {action:'approve'|'reject';proposal:string;evidence:string});
const explanation={
  sealed:'El ejercicio está sellado. Consulta la versión vigente.',
  locked:'El ejercicio tiene periodos bloqueados. Consulta al titular del despacho.',
  source:'Cambió el diario original. Comprueba el corte antes de continuar.',
  evidence:'Hay documentos sin vigencia. Revisa primero los soportes del expediente.'
};
const labels={pending:'En revisión',approved:'Aprobada',rejected:'Devuelta'};
const states={pending:'Reserva',approved:'Aplicación',rejected:'Rechazo archivado'};
const buttons={prepare:'Proponer reversión',approve:'Aprobar reversión',reject:'Devolver reversión'};

function Impacto({plan:p}:{plan:UnapplyPlan}) {
  return <div className="space-y-2 wrap-anywhere">
    <h4 className="font-semibold">{p.account} · Versión {p.version} · {p.currency}</h4>
    <p className="text-xs">Estado {p.statement} · PDF {p.support.slice(7,19)}</p>
    {p.kind==='allocation_group'?<>
      <p>Aplicación {p.targetGroup.slice(0,8)} · Borrador B</p>
      <ul className="max-h-44 divide-y overflow-auto tabular-nums">
        {p.impact.map(line=><li key={line.line} className="py-1">
          {line.date} · Renglón {line.line.slice(0,8)} · {presentMoney(line.amount)} {line.currency}
          <p>Aplicado · {presentMoney(line.appliedBefore)} → {presentMoney(line.appliedAfter)} {line.currency}</p>
          <p>Pendiente · {presentMoney(line.remainingBefore)} → {presentMoney(line.remainingAfter)} {line.currency}</p>
        </li>)}
      </ul>
    </>:<>
    <ul className="max-h-44 divide-y overflow-auto tabular-nums">
      {p.changes.map(c=><li key={c.line} className="py-1">
        {c.reference || 'Sin referencia'} · Versión {c.version} · {c.date} · {presentMoney(c.amount)} {p.currency}
        {' → '}{c.nextAmount===null?'Retiro':c.nextDate+' · '+presentMoney(c.nextAmount)+' '+p.currency}
      </li>)}
    </ul>
    <p>La reversión libera grupos completos, incluidos los repartos de una misma conversión USD.
      Los rechazos anteriores se conservan en la bitácora.</p>
    </>}
    <ul className="max-h-56 divide-y overflow-auto tabular-nums">
      {p.parts.map(r=><li key={r.proposal+r.line+r.movement} className="py-1">
        {states[r.status]} · Grupo {r.proposal.slice(0,8)} · Póliza {r.journal} · Partida {r.movement}
        <p>{r.date} · Banco {presentMoney(r.amount)} {r.currency} · Parte {presentMoney(r.nominal)} {r.currency}
          {r.currency==='USD' && ' · TC '+r.rate+' · '+presentMoney(r.mxn)+' MXN'}</p>
      </li>)}
      {p.transit.map(t=><li key={t.proposal} className="py-1">
        {states[t.status]} · Tránsito {t.transit} · {t.date} · {presentMoney(t.amount)} {p.currency}
      </li>)}
    </ul>
    {p.journals.length>0 && <p className="font-semibold">Pólizas completas a retirar del borrador B · {p.journals.join(', ')}</p>}
    {p.kind==='allocation_group'?
      p.journals.length>0 && <p>Revisa las aplicaciones que queden sin contabilizar después de retirar estas pólizas.</p>:
      <p>Se conserva el corte A. Después de aprobar, rectifica la lectura y vuelve a conciliar las partidas liberadas.</p>}
  </div>;
}

export function ListaReversiones({report:r,choose,blocked}:{
  report:UnapplyReport;choose:(c:Choice)=>void;blocked:boolean;
}) {
  const pending=r.history.filter(h=>h.status==='pending');
  const options=r.options.filter(p=>!pending.some(h=>h.details.statement===p.statement));
  return <div className="space-y-2">
    {r.stop && <p role="alert">{explanation[r.stop]}</p>}
    {!r.stop && !pending.length && !options.length && <p>Sin aplicaciones pendientes de liberar.</p>}
    {options.map(p=><div key={p.signature} className="space-y-2 rounded-lg border p-3">
      <Impacto plan={p} />
      {(p.kind==='allocation_group'? !blocked : blocked) && r.permission==='prepare' &&
        <Button onClick={()=>choose({details:p,action:'prepare'})}>{buttons.prepare}</Button>}
    </div>)}
    <h4 className="font-semibold">Bitácora de reversiones · {r.history.length}</h4>
    {r.history.map(h=><details key={h.proposal} open={h.status==='pending'} className="space-y-2 rounded-lg border p-3 wrap-anywhere">
      <summary className="cursor-pointer">{labels[h.status]} · {h.details.kind==='allocation_group'
        ? 'Aplicación '+h.details.targetGroup.slice(0,8) : 'Versión '+h.details.version} · {h.preparedAt.slice(0,10)}</summary>
      <Impacto plan={h.details} />
      <p>Motivo · {h.reason}</p>
      <p className="text-xs">Solicitud {h.proposal} · Preparó {h.preparedBy} · {h.preparedAt} · Soporte {h.evidence}</p>
      {h.decision && <><p>Revisión · {h.reviewReason}</p>
        <p className="text-xs">Acuse {h.decision} · Revisó {h.reviewedBy} · {h.reviewedAt}</p></>}
      {(blocked || h.details.kind==='allocation_group') && r.permission==='review' && h.status==='pending' && r.stop!=='sealed' &&
        <div className="flex flex-wrap gap-2">
        {h.canApprove?<Button onClick={()=>choose({...h,action:'approve'})}>{buttons.approve}</Button>:
          <p>Comprueba si cambió la lectura o si otra persona debe revisarla.</p>}
        <Button onClick={()=>choose({...h,action:'reject'})}>{buttons.reject}</Button>
      </div>}
    </details>)}
  </div>;
}

export function DesaplicarEjercicio({workspace:w,busy,refresh}:Props) {
  const [report,setReport]=useState<UnapplyReport>();
  const [choice,choose]=useState<Choice>();
  const [reason,setReason]=useState('');
  const [evidence,setEvidence]=useState('');
  const [targetGroup,setTargetGroup]=useState('');
  const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  const lock=useRef(false);
  const active=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  if (!w.model || w.frozen) return null;
  const groups=w.model.cash?.groups.filter(group=>group.status==='approved')??[];
  if (!w.blocked && !groups.length && !w.links.some(l=>l.operation==='prepareUnapply')) return null;
  const documents=w.documents.filter(d=>Math.floor(d.month/100)===w.year);
  function reset() {choose(undefined);setReason('');setEvidence('');}
  async function request(cmd?:UnapplyAction,target?:string) {
    if (!active.current || lock.current || busy) return;
    lock.current=true;
    setWorking(true);
    setError('');
    try {
      if (cmd) {
        await confirmUnapply(w,cmd);
        if (active.current) await refresh();
      } else {
        const next=await listUnapply(w,target);
        if (active.current) setReport(next);
      }
    } catch {
      if (!active.current) return;
      setError(cmd?'No se pudo verificar el acuse. Actualiza el ejercicio y consulta la bitácora antes de volver a confirmar.':
        'No se pudieron consultar los cruces. Verifica tu acceso y actualiza el ejercicio.');
      setReport(undefined);
      reset();
    } finally {
      lock.current=false;
      if (active.current) setWorking(false);
    }
  }
  function submit(c:Choice) {
    const args={request:crypto.randomUUID(),signature:c.details.signature,reason,
      targetGroup:c.details.kind==='allocation_group'?c.details.targetGroup:undefined};
    void request(c.action==='prepare'?{...args,action:c.action,evidence}:
      {...args,action:c.action,proposal:c.proposal,evidence:c.evidence});
  }
  return <section aria-label="Reversiones del despacho" className="min-w-0 space-y-2 border-t pt-2">
    <fieldset className="min-w-0 space-y-2" disabled={busy || working}>
      <Button aria-expanded={!!report} onClick={()=>{if(report){setReport(undefined);reset();}else void request();}}>
        {report?'Ocultar reversiones':'Revisar reservas y aplicaciones'}
      </Button>
      {!choice && w.permission==='prepare' && !w.blocked && !w.model.sourceChanged && groups.length>0 &&
        <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0">Aplicación aprobada
          <select className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={targetGroup}
            onChange={e=>{setTargetGroup(e.target.value);setReport(undefined);setError('');}}>
            <option value="">Selecciona una aplicación</option>
            {groups.map(group=>{
              const line=w.model?.cash?.lines.find(item=>item.id===group.parts[0]?.line);
              return <option key={group.proposal} value={group.proposal}>
                {groupAmounts(group).nominal} {line?.currency} · {line?.date} · Grupo {group.proposal.slice(0,8)}
              </option>;
            })}
          </select>
        </label>
        <Button disabled={!targetGroup} onClick={()=>void request(undefined,targetGroup)}>Ver impacto de la reversión</Button>
      </div>}
      {working && <p role="status">Verificando cruces y pólizas…</p>}
      {error && <p role="alert">{error}</p>}
      {report && !choice && <ListaReversiones report={report} choose={choose} blocked={w.blocked} />}
      {choice && <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
        <h3 className="font-semibold">{buttons[choice.action]} · Borrador {w.year}</h3>
        <Impacto plan={choice.details}/>
        {choice.action==='prepare'?<label className="block">Soporte de la reversión
          <select className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={evidence} onChange={e=>setEvidence(e.target.value)}>
            <option value="">{documents.length?'Selecciona un documento':'Agrega un soporte al expediente del ejercicio'}</option>
            {documents.map(d=><option key={d.id} value={d.digest}>{d.label}</option>)}
          </select>
        </label>:<p className="wrap-anywhere">Soporte · {documents.find(d=>d.digest===choice.evidence)?.label??choice.evidence}</p>}
        <label className="block">Motivo de la reversión o decisión
          <input className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" minLength={8} maxLength={300}
            value={reason} onChange={e=>setReason(e.target.value)} placeholder="De 8 a 300 caracteres" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button onClick={reset}>Volver</Button>
          <Button variant="warning" disabled={reason.trim().length<8 || (choice.action==='prepare' && !evidence)}
            onClick={()=>submit(choice)}>{choice.action==='prepare'?'Enviar a revisión':
              choice.action==='approve'?'Confirmar reversión en B':'Confirmar devolución de reversión'}</Button>
        </div>
      </div>}
    </fieldset>
  </section>;
}
