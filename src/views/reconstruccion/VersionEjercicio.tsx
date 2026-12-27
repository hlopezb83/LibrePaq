import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { confirmYear, loadYear, stepsFor, type YearPreview, type YearStep } from '../../lib/rebuild-year';
import { presentMoney } from '../../shared/rebuild-comparison';
import { Celda, TablaEjercicio } from './TablaEjercicio';

type Props = {workspace:RebuildWorkspace;busy:boolean;refresh:()=>Promise<void>};
const names = { seal:'Sellar informe anual', review:'Aprobar contenido', reject:'Devolver al preparador', activate:'Confirmar cambio anual' };
const labels = { draft:'Pendiente de preparación', sealed:'Pendiente de revisión independiente', reviewed:'Pendiente del titular' };
const months = ['','Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre','Ajustes'];

export function ControlAnual({ report:x }: {report:YearPreview}) {
  return <div className="space-y-3">
    <p className="font-semibold">{labels[x.stage]} · {x.year} · Generación {x.generation}</p>
    <p>{x.target===x.draftId ? 'Cambio propuesto de A a B' : 'Regreso propuesto de B a A'} para los 12 meses y el periodo 13.
      El libro anterior queda disponible para consulta. En este ensayo se protegen el diario original y los cierres oficiales.</p>
    <p>Pólizas registradas para {x.year+1} · {x.nextJournals}</p>
    {x.alerts.length>0 && <ul role="alert" className="list-inside list-disc rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      {x.alerts.map(t=><li key={t}>{t}</li>)}</ul>}
    <TablaEjercicio title="Comparación anual en MXN" columns={['Periodo','Pólizas A','Pólizas B','Cargos A','Abonos A','Cargos B','Abonos B']}
      rows={x.snapshot} row={(a,i)=>{
        const b=x.draft[i]!;
        return <tr key={a.period}><th scope="row">{months[a.period]}</th>
          <Celda label="Pólizas A">{a.journals}</Celda><Celda label="Pólizas B">{b.journals}</Celda>
          <Celda label="Cargos A">{presentMoney(a.debit)}</Celda><Celda label="Abonos A">{presentMoney(a.credit)}</Celda>
          <Celda label="Cargos B">{presentMoney(b.debit)}</Celda><Celda label="Abonos B">{presentMoney(b.credit)}</Celda>
        </tr>;
      }} />
    <p className="wrap-anywhere text-xs">Huella del informe · {x.digest}</p>
    {x.history.length>0 && <details><summary className="cursor-pointer">Historial anual · {x.history.length}</summary>
      <ol className="divide-y">{x.history.map(h=><li key={h.request} className="wrap-anywhere py-2">
        <strong>{names[h.step]} · Destino {h.target===x.draftId?'B':'A'}</strong> · {h.at.slice(0,10)}
        <p>{h.reason}</p><p>Acuse · {h.request}</p></li>)}</ol>
    </details>}
  </div>;
}

export function VersionEjercicio({workspace:w,busy,refresh}:Props) {
  const [report,setReport]=useState<YearPreview>();
  const [working,setWorking]=useState(false);
  const [choice,setChoice]=useState<{step:YearStep;request:string}>();
  const [doc,setDoc]=useState('');
  const [reason,setReason]=useState('');
  const [alert,setAlert]=useState('');
  const [receipt,setReceipt]=useState('');
  const active=useRef(false), lock=useRef(false);
  useLayoutEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  if (!w.model || !w.yearEnabled) return null;
  const originals=w.documents.filter(d=>d.month===w.year*100+12 && d.kind==='support');
  const selected=report?.document ?? doc;
  async function perform(confirm=false) {
    if (!active.current || busy || lock.current) return;
    lock.current=true;
    setWorking(true);
    setAlert('');
    try {
      if (confirm && choice && report) {
        const accepted=await confirmYear(w,report,{...choice,document:selected,reason});
        if (accepted.step==='activate') {
          window.dispatchEvent(new CustomEvent('lp:exercise-activated',{detail:{company:w.company,year:w.year}}));
        }
        if (!active.current) return;
        setReceipt(accepted.request);
        setReason('');
        setChoice(undefined);
        setReport(undefined);
        await refresh();
        if (accepted.step==='activate' || !active.current) return;
      }
      const result=await loadYear(w);
      if (active.current) setReport(result);
    } catch {
      if (!active.current) return;
      setAlert('Actualiza el ejercicio y revisa la autorización, el informe y el último acuse antes de continuar.');
      setReport(undefined);
      setChoice(undefined);
      await refresh();
    } finally {
      lock.current=false;
      if (active.current) setWorking(false);
    }
  }
  return <section aria-label="Sustitución anual de laboratorio" className="space-y-3 rounded-xl border border-indigo-200 bg-white p-4 print:hidden">
    <h3 className="font-semibold">Simulación anual · Libro {w.activeBook===w.model.books.draft.id?'B':'A'} vigente · Generación {w.generation}</h3>
    <p>El cambio solo se aplica al laboratorio de {w.year}. Se requieren preparador, revisor independiente y titular del despacho.</p>
    <fieldset className="min-w-0 space-y-3" disabled={busy || working}>
      <Button aria-expanded={!!report} onClick={()=>{ if(report){setReport(undefined);setChoice(undefined);} else void perform(); }}>
        {report?'Ocultar revisión anual':'Revisar sustitución anual'}
      </Button>
      {working && <p role="status">Verificando el ejercicio…</p>}
      {alert && <p role="alert">{alert}</p>}
      {receipt && <p role="status" className="wrap-anywhere">Acuse anual · {receipt}</p>}
      {report && <>
        <ControlAnual report={report} />
        {report.document && <p>Informe sellado · {originals.find(d=>d.id===report.document)?.label ?? 'Comprobar vigencia en el expediente'}</p>}
        {stepsFor(w,report).includes('seal') && <label className="block">Informe de cierre y apertura siguiente
          <select name="yearDocument" value={doc} className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" onChange={e=>{setDoc(e.target.value);setChoice(undefined);}}>
            <option value="">Selecciona el soporte de diciembre</option>
            {originals.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
          </select></label>}
        {stepsFor(w,report).length>0 && <label className="block">Motivo y controles comprobados
          <textarea name="yearReason" className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" maxLength={400} value={reason}
            onChange={e=>{setReason(e.target.value);setChoice(undefined);}} /></label>}
        {choice ? <div className="space-y-2 rounded-lg bg-indigo-50 p-3">
          <p><strong>{names[choice.step]}</strong> · {w.year} · Destino {report.target===report.draftId?'B':'A'} · Periodos 1 a 13</p>
          <p>{reason}</p>
          <Button onClick={()=>setChoice(undefined)}>Volver</Button>{' '}
          <Button variant="primary" onClick={()=>void perform(true)}>Confirmar en el laboratorio</Button>
        </div> : <div className="flex flex-wrap gap-2">{stepsFor(w,report).map(step=>
          <Button key={step} disabled={!selected || reason.trim().length<12}
            onClick={()=>setChoice({step,request:crypto.randomUUID()})}>{names[step]}</Button>)}</div>}
      </>}
    </fieldset>
  </section>;
}
