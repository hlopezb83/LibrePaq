import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { presentMoney } from '../../shared/rebuild-comparison';
import { confirmJournals, journalTotal, previewJournals, type JournalPreview, type JournalSelection } from '../../lib/rebuild-journals';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { TablaEjercicio, Celda } from './TablaEjercicio';

type Props = { workspace:RebuildWorkspace; busy:boolean; refresh:()=>Promise<void> };
const periodName=(n:number)=>n===13?'P13 · Ajustes':'P'+String(n).padStart(2,'0');

export function SeleccionPolizas({ workspace:w, report, submit }:{
  workspace:RebuildWorkspace; report:JournalPreview; submit:(cmd:JournalSelection)=>void;
}) {
  const [selected,setSelected]=useState<string[]>([]);
  const [digest,setDigest]=useState('');
  const [command,setCommand]=useState<JournalSelection>();
  const docs=w.documents.filter(d=>Math.floor(d.month/100)===w.year);
  const document=docs.find(d=>d.digest===digest);
  const canEdit=w.permission==='prepare' && report.permission==='prepare' && !w.frozen &&
    !report.blocked && !w.blocked && !w.model?.sourceChanged;
  const rows=report.items.filter(j=>selected.includes(j.id));
  const shown=command?rows:report.items;
  if (!report.items.length) return <p>Sin pólizas aprobadas pendientes de este tipo.</p>;
  const total=journalTotal(shown);
  return <div className="min-w-0 space-y-2">
    <p>{command?'Confirmación de la selección':'Vista previa'} · {shown.length===1?'1 póliza':shown.length+' pólizas'} · Cargos {total} MXN · Abonos {total} MXN</p>
    {canEdit && !command && <p>Selecciona hasta 100 pólizas. Confirma solo las amparadas por el mismo soporte.</p>}
    <TablaEjercicio key={command?'confirm':'select'} rows={shown} title="Pólizas aprobadas del corte sin partidas bancarias" hideTitle
      columns={['Tipo y folio','Periodo','Fecha','Partidas','Cargos MXN','Abonos MXN',...(canEdit && !command?['Incorporar']:[])]}
      row={j=><tr key={j.id}>
        <th scope="row">{j.kind} · {j.folio}</th>
        <Celda label="Periodo">{periodName(j.period)}</Celda><Celda label="Fecha">{j.date}</Celda>
        <Celda label="Partidas">{j.lines}</Celda><Celda label="Cargos MXN">{presentMoney(j.debit)}</Celda>
        <Celda label="Abonos MXN">{presentMoney(j.credit)}</Celda>
        {canEdit && !command && <Celda label="Incorporar">
          <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" aria-label={'Incorporar '+j.kind+' '+j.folio+' · '+periodName(j.period)+' · '+j.date}
            checked={selected.includes(j.id)} disabled={selected.length>=100 && !selected.includes(j.id)}
            onChange={e=>setSelected(e.target.checked?[...selected,j.id]:selected.filter(id=>id!==j.id))} />
        </Celda>}
      </tr>} />
    {canEdit && !command && <>
      <label className="block text-xs font-medium text-slate-700">Soporte fiscal del ejercicio
        <select className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={digest} onChange={e=>setDigest(e.target.value)}>
          <option value="">Selecciona el soporte</option>
          {docs.map(d=><option key={d.id} value={d.digest}>{d.label}</option>)}
        </select>
      </label>
      {!docs.length && <p>Agrega un documento del ejercicio en el expediente fiscal y actualiza el panel.</p>}
      <Button disabled={!rows.length || !document} onClick={()=>setCommand({
        request:crypto.randomUUID(),journals:rows.map(j=>j.id),evidence:digest
      })}>Revisar selección · {rows.length}</Button>
    </>}
    {canEdit && command && <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-slate-800">
      <p className="wrap-anywhere">{document?.label}</p>
      <p>Se conservarán las cuentas de origen, los importes y el periodo de cada póliza en el borrador B.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={()=>setCommand(undefined)}>Volver a la selección</Button>
        <Button variant="primary" disabled={!document} onClick={()=>submit(command)}>Confirmar pólizas en B</Button>
      </div>
    </div>}
  </div>;
}

export function PolizasNoBancarias(props:Props) {
  const {workspace:w}=props;
  if (!w.model || w.frozen) return null;
  return <Panel {...props} key={[w.company,w.year,w.model.run,w.model.revision,w.permission,w.blocked,
    w.model.sourceChanged,...w.documents.map(d=>d.id)].join('/')} />;
}

function Panel({workspace,busy,refresh}:Props) {
  const last=workspace.links.find(link=>link.operation==='propose' && link.revision===workspace.model?.revision);
  const [report,setReport]=useState<JournalPreview>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const mounted=useRef(false);
  const lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function run(command?:JournalSelection) {
    if (lock.current || busy || !mounted.current) return;
    lock.current=true;
    setWorking(true);
    setError('');
    try {
      if (command && report) {
        await confirmJournals(workspace,report,command);
        if (mounted.current) await refresh();
      } else {
        const result=await previewJournals(workspace);
        if (mounted.current) setReport(result);
      }
    } catch {
      if (!mounted.current) return;
      setError(command ? 'Verifica los acuses del expediente. Si la revisión sigue igual puedes reintentar esta selección.' :
        'No se pudo consultar el corte. Actualiza el ejercicio y comprueba el acceso.');
      if (command) await refresh();
    } finally {
      lock.current=false;
      if (mounted.current) setWorking(false);
    }
  }
  return <section aria-label="Pólizas no bancarias" className="min-w-0 rounded-xl border p-3 print:hidden">
    {last && <p role="status">Última propuesta de póliza registrada en B · Revisión {last.revision}.
      Consulta los acuses y soportes en el expediente fiscal.</p>}
    <fieldset className="min-w-0 space-y-2" disabled={busy || working}>
      <Button aria-expanded={!!report} onClick={()=>report?setReport(undefined):void run()}>
        {report?'Ocultar pólizas no bancarias':'Consultar pólizas no bancarias'}
      </Button>
      {working && <p role="status">Comprobando el corte…</p>}
      {error && <p role="alert">{error}</p>}
      {report && <SeleccionPolizas workspace={workspace} report={report} submit={cmd=>void run(cmd)} />}
    </fieldset>
  </section>;
}
