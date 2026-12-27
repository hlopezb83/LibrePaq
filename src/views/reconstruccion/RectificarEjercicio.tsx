import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { rectify, type Rectification, type RectificationAction, type RectificationReport } from '../../lib/rebuild-rectify';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { presentMoney } from '../../shared/rebuild-comparison';
import { DesaplicarEjercicio } from './DesaplicarEjercicio';
import { c39 } from '../../components/ui/cls';

type Props = { workspace:RebuildWorkspace; busy:boolean; refresh:()=>Promise<void> };
type Selection = Pick<RectificationAction,'action'|'id'> & { details:Rectification };
const labels = { approved:'Aprobada',pending:'Pendiente',rejected:'Devuelta' };
const actions = { prepare:'Proponer rectificación',approve:'Aprobar rectificación',reject:'Devolver propuesta' };

function CambioDocumentado({ details:d }: { details:Rectification }) {
  if (d.kind==='support') return <div className="space-y-1 wrap-anywhere">
    <h4 className="font-medium">Reemplazo de soporte fiscal</h4>
    <p>Original · {d.before} · {d.oldDigest.slice(7,15)}</p>
    <p>Vigente · {d.after}</p>
    <p>Revisiones vinculadas · {d.revisions.join(', ')}</p>
    <p>El vínculo se actualizará en las revisiones indicadas. Se conserva el original.</p>
  </div>;
  return <div className="space-y-1">
    <h4 className="font-medium">Estado bancario · {d.account} · Versión {d.version}</h4>
    <p>Compara los movimientos del borrador con la lectura verificada. Las líneas nuevas requieren una incorporación posterior.</p>
    <ol className="max-h-72 list-inside list-decimal divide-y overflow-auto tabular-nums">
      {d.lines.map(l => <li key={l.line} className="wrap-anywhere py-1">
        Versión {l.version} · {l.date} · {presentMoney(l.amount)} {d.currency} · {l.reference || 'Sin referencia'} · Página {l.page}
        <p className="font-medium">{l.nextAmount === null ?
          'Retirar del borrador y conservar el antecedente. No hay una ocurrencia idéntica en el ejercicio.' :
          'Versión ' + d.version + ' · ' + l.nextDate + ' · ' + presentMoney(l.nextAmount) + ' ' +
            d.currency + ' · ' + (l.nextReference || 'Sin referencia') + ' · Página ' + l.nextPage}</p>
      </li>)}
    </ol>
    {d.reserved && <p role="alert">Hay aplicaciones o tránsitos asociados. El despacho debe revisar la reversión antes de rectificar.</p>}
  </div>;
}

export function ListaRectificaciones({ report, blocked, select }:{
  report:RectificationReport; blocked:boolean; select:(choice:Selection)=>void;
}) {
  const options = report.options.filter(d=>!report.history.some(h=>h.status==='pending' &&
    h.details.kind===d.kind && h.details.target===d.target));
  return <div className="space-y-3">
    {report.sourceChanged && <p role="alert">Cambió el diario o el catálogo original. Revisa el corte con el despacho.</p>}
    {blocked && !options.length && !report.history.some(h=>h.status==='pending') &&
      <p>No hay una sustitución verificable. Comprueba la vigencia del soporte, el enlace y la última lectura con Tesorería.</p>}
    {options.map(d=><div className="space-y-2 rounded-lg border p-3" key={d.signature}>
      <CambioDocumentado details={d} />
      {blocked && !report.sourceChanged && report.permission==='prepare' && !(d.kind==='statement' && d.reserved) &&
        <Button onClick={()=>select({action:'prepare',id:d.signature,details:d})}>{actions.prepare}</Button>}
    </div>)}
    <h4 className="font-semibold">Bitácora de rectificaciones · {report.history.length}</h4>
    {report.history.map(h=><details key={h.proposal} open={h.status==='pending'} className="space-y-2 rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">{labels[h.status]} · {h.details.kind==='statement'?'Estado de cuenta':'Soporte'} · {h.preparedAt.slice(0,10)}</summary>
      <CambioDocumentado details={h.details} />
      <p>Motivo · {h.reason}</p>
      <p className="wrap-anywhere text-xs">Solicitud · {h.proposal} · Preparó {h.preparedBy} · {h.preparedAt}</p>
      {h.decision && <><p>Revisión · {h.reviewReason}</p>
        <p className="wrap-anywhere text-xs">Acuse · {h.decision} · Revisó {h.reviewedBy} · {h.reviewedAt}</p></>}
      {blocked && h.status==='pending' && report.permission==='review' && <div className={c39}>
        {h.canApprove ? <Button onClick={()=>select({action:'approve',id:h.proposal,details:h.details})}>{actions.approve}</Button> :
          <p>No es posible aprobar esta versión. Revisa la vigencia de la propuesta y quién la preparó.</p>}
        <Button onClick={()=>select({action:'reject',id:h.proposal,details:h.details})}>{actions.reject}</Button>
      </div>}
    </details>)}
  </div>;
}

export function RectificarEjercicio(props: Props) {
  const {workspace:w} = props;
  if (!w.model || w.frozen) return null;
  const key = [w.company,w.year,w.permission,w.model.run,w.model.revision,w.blocked,
    ...w.documents.map(d=>d.digest),...w.statements.map(s=>s.statement+'/'+s.version)].join('/');
  return <Panel key={key} {...props} />;
}

function Panel({workspace,busy,refresh}: Props) {
  const [report,setReport] = useState<RectificationReport>();
  const [choice,select] = useState<Selection>();
  const [reason,setReason] = useState('');
  const [working,setWorking] = useState(false);
  const [error,setError] = useState('');
  const active = useRef(false);
  const lock = useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  async function request(cmd?:RectificationAction) {
    if (busy || lock.current || !active.current) return;
    lock.current=true;
    setWorking(true);
    setError('');
    try {
      const next=await rectify(workspace,cmd);
      if (!active.current) return;
      setReport(next);
      select(undefined);
      setReason('');
      if (cmd) await refresh();
    } catch {
      if (!active.current) return;
      setReport(undefined);
      select(undefined);
      setReason('');
      setError(cmd ? 'No se pudo verificar el acuse. Actualiza el ejercicio y consulta la bitácora antes de volver a confirmar.' :
        'No se pudieron consultar las rectificaciones. Actualiza el ejercicio y comprueba tu autorización.');
      await refresh();
    } finally {
      lock.current=false;
      if (active.current) setWorking(false);
    }
  }
  return <section aria-label="Rectificaciones del despacho" className="space-y-2 rounded-xl border p-3 print:hidden">
    <fieldset disabled={busy || working} className="min-w-0 space-y-2">
      <Button aria-expanded={!!report} onClick={()=>{ if (report) {setReport(undefined);select(undefined);setReason('');} else void request(); }}>
        {report ? 'Ocultar rectificaciones' : 'Revisar rectificaciones'}
      </Button>
      {working && <p role="status">Verificando las versiones…</p>}
      {error && <p role="alert">{error}</p>}
      {report && !choice && <ListaRectificaciones report={report} blocked={workspace.blocked} select={select} />}
      {choice && <div className="space-y-2 rounded-lg bg-blue-50 p-3">
        <h3 className="font-semibold">{actions[choice.action]} · Borrador {workspace.year}</h3>
        <CambioDocumentado details={choice.details} />
        <label className="block">Motivo de la decisión
          <input maxLength={300} minLength={8} value={reason} onChange={e=>setReason(e.target.value)}
            className="mt-1 w-full rounded border bg-white p-2" placeholder="De 8 a 300 caracteres" />
        </label>
        <div className={c39}>
          <Button onClick={()=>{select(undefined);setReason('');}}>Volver</Button>
          <Button variant="primary" disabled={reason.trim().length<8}
            onClick={()=>void request({action:choice.action,id:choice.id,request:crypto.randomUUID(),reason})}>
            {choice.action==='prepare'?'Confirmar propuesta':choice.action==='approve'?'Confirmar aprobación':'Confirmar devolución'}
          </Button>
        </div>
      </div>}
      {!choice && <DesaplicarEjercicio workspace={workspace} busy={busy || working} refresh={refresh}/>}
    </fieldset>
  </section>;
}
