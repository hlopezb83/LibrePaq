import { useEffect, useId, useRef, useState } from 'react';
import { Button, ModalShell, StatusBadge } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { canConsultRatification, ratificationMessage, requestRatification, type AddRatification, type RatificationScope } from '../../lib/ratificacion-add';
import type { Poliza } from '../../shared/types';

function versionVisible(entry:Poliza | AddRatification) {
  const row='movements' in entry;
  const header=row ? [entry.tipo,entry.folio,entry.ejercicio,entry.periodo,entry.fecha.slice(0,10),
    entry.concepto,entry.cfdiUuid?.toUpperCase()] : [entry.kind,entry.number,entry.year,entry.period,entry.date,
    entry.concept,entry.uuid?.toUpperCase()];
  // El orden de las partidas antiguas puede diferir del orden de lectura de la constancia.
  const lines=row ? entry.movements.map(m=>JSON.stringify([m.accountCode,m.cargo,m.abono])) :
    entry.lines.map(m=>JSON.stringify([m.code,m.debit,m.credit]));
  return JSON.stringify([header,lines.sort()]);
}

export function RatificacionAdd({pol,locked,consult}:{pol:Poliza;locked:boolean;consult?:boolean}) {
  const ctx=useOptionalCompany();
  const role=ctx?.effectiveCompanyRole;
  if (!ctx?.actorId || ctx.activeCompanyId!==pol.companyId || ctx.isRoleResolving ||
    ctx.isReadOnlySupportMode || ctx.isReadOnlyClient) return consult === undefined ? null : <span>Sin verificar.</span>;
  if (!['CONTADOR','SOCIO','OWNER'].includes(role ?? '') || !canConsultRatification() ||
    pol.systemJobKey?.startsWith('LIBRECARGA:')) {
    return consult === undefined ? null : <span>Sin acceso para verificar. Consulta a Contabilidad.</span>;
  }
  const scope={company:pol.companyId,journal:pol.id,actor:ctx.actorId};
  const version=consult === undefined ? undefined : versionVisible(pol);
  return <Review key={JSON.stringify([scope,role,locked,consult,version,pol.cfdiUuids,pol.movements.map(m=>m.id)])}
    scope={scope} locked={locked} consult={consult} version={version} />;
}

function Review({scope,locked,consult,version}:{scope:RatificationScope;locked:boolean;consult?:boolean;version?:string}) {
  const dialogRef=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  const guard=useRef(false);
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [data,setData]=useState<AddRatification>();
  const [reason,setReason]=useState('');
  const [evidence,setEvidence]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const stale=version && data && version!==versionVisible(data);
  const issue=stale ? 'RATIFY_STALE' : locked ? 'RATIFY_LOCKED' : data?.issue;
  const ready=confirmed && reason.trim().length>=8 && evidence.trim().length>=4;
  // Solo la ficha exacta consulta al abrir. En el listado cada lectura es explícita.
  const {company,journal,actor}=scope;
  useEffect(()=>{
    if (!consult || open) return;
    let active=true, reading=false;
    const refresh=()=>{
      if (reading || guard.current) return;
      reading=true;
      setBusy(true);
      setData(undefined);
      setError('');
      requestRatification({company,journal,actor}).then(result=>{
        if (active) setData(result);
      }).catch(e=>{
        if (active) setError(ratificationMessage(e instanceof Error ? e.message : ''));
      }).finally(()=>{
        if (active) { reading=false; setBusy(false); }
      });
    };
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>{active=false; window.removeEventListener('focus',refresh);};
  },[consult,open,company,journal,actor]);
  async function run(save:boolean) {
    if (guard.current || (save && (!data || issue || data.proof || !ready))) return;
    guard.current=true;
    setBusy(true);
    setError('');
    if (!save) {
      setOpen(true);
      setData(undefined);
      setConfirmed(false);
      setReason('');
      setEvidence('');
    }
    try {
      const result=await requestRatification(scope,save && data ?
        {revision:data.revision, reason:reason.trim(), evidence:evidence.trim(), confirmed} : undefined);
      setData(result);
    } catch (e) {
      setData(undefined);
      setError(ratificationMessage(e instanceof Error ? e.message : ''));
    } finally { setBusy(false); guard.current=false; }
  }
  const input='mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal focus:ring-2 focus:ring-blue-600';
  return <>
    {consult !== undefined && <span role="status" className="break-words">
      {busy ? 'Comprobando…' : error ? 'Sin verificar. Vuelve a consultar.' :
        stale ? 'La póliza cambió. Actualiza la ficha.' :
        data?.proof ? <><StatusBadge tone="emerald">Constancia vigente de esta versión</StatusBadge>
          {issue && issue !== 'RATIFY_LOCKED' && ' ' + ratificationMessage(issue)}</> :
        data ? (issue ? 'Sin constancia. ' + ratificationMessage(issue) : 'Pendiente de ratificación.') : 'Sin consultar.'}
    </span>}
    <Button variant="secondary" size="sm" disabled={busy} onClick={()=>void run(false)} aria-haspopup="dialog">
      {data?.proof ? 'Ver constancia' : locked || (consult !== undefined && (!data || issue)) ?
        'Consultar ratificación' : 'Revisar y ratificar'}
    </Button>
    {open && <ModalShell dialogRef={dialogRef} titleId={titleId} isOpen={open} busy={busy} maxWidth="2xl"
      onClose={()=>{if(!guard.current) setOpen(false);}}
      title={data?.proof ? 'Constancia de ratificación' : 'Revisión de aprobación histórica'}
      subtitle={data ? data.kind+' #'+data.number+' · '+formatShortDate(data.date)+' · P'+String(data.period).padStart(2,'0')+'/'+data.year : undefined}>
      {error && <div className="space-y-3"><p role="alert">{error}</p>
        <Button variant="secondary" onClick={()=>void run(false)}>Volver a consultar</Button></div>}
      {busy && <p role="status">{data ? 'Registrando ratificación…' : 'Consultando la póliza…'}</p>}
      {data && <div className="min-w-0 space-y-4 break-words text-sm text-slate-800">
        <p className="font-semibold">{data.concept}</p>
        <p className="break-all font-mono text-xs">CFDI · {data.uuid}</p>
        <table className="w-full table-fixed text-[11px] tabular-nums sm:text-xs">
          <thead><tr><th className="w-[36%] text-left">Cuenta</th><th className="text-right">Cargo</th><th className="text-right">Abono</th></tr></thead>
          <tbody>{data.lines.map((line,i)=><tr className="border-t border-slate-200" key={i}>
            <td className="py-2 pr-1"><span className="block font-mono">{line.code}</span>{line.name}</td>
            <td className="text-right">{line.debit ? formatCurrency(line.debit) : '—'}</td>
            <td className="text-right">{line.credit ? formatCurrency(line.credit) : '—'}</td>
          </tr>)}</tbody>
        </table>
        <p className="text-xs text-slate-600">Líneas bancarias con vínculo directo en esta versión · {data.bankCount}.
          El detalle de cruces agrupados se consulta en la ficha de la póliza.</p>
        {data.proof && <div role="status" className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <StatusBadge tone="emerald">Ratificación registrada</StatusBadge>
          <p>{data.proof.name} · {new Date(data.proof.at).toLocaleString('es-MX')}</p>
          <p>Motivo · {data.proof.reason}</p><p>Evidencia · {data.proof.evidence}</p>
          <p className="text-xs">La constancia corresponde a estas partidas. La aprobación original se conserva sin cambios.</p>
        </div>}
        {issue && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">{ratificationMessage(issue)}</p>}
        {!data.proof && !issue && <fieldset disabled={busy} className="min-w-0 space-y-3">
          <p>Se registrarán tu usuario y la fecha actual. Las partidas, los cruces y la aprobación original se conservan.</p>
          <label className="block font-semibold">Motivo de la ratificación
            <input className={input} required value={reason} minLength={8} maxLength={500}
              onChange={e=>setReason(e.target.value)} placeholder="Describe lo que verificaste (mínimo 8 caracteres)" />
          </label>
          <label className="block font-semibold">Referencia de la evidencia
            <input className={input} required value={evidence} minLength={4} maxLength={240}
              onChange={e=>setEvidence(e.target.value)} placeholder="Folio, expediente o página del estado de cuenta" />
          </label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 shrink-0"
            checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />Revisé estas partidas y la evidencia indicada.</label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={()=>setOpen(false)}>Cancelar</Button>
            <Button variant="primary" disabled={!ready || busy} onClick={()=>void run(true)}>Ratificar aprobación</Button>
          </div>
        </fieldset>}
      </div>}
    </ModalShell>}
  </>;
}
