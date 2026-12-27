import { useLayoutEffect, useRef, useState } from 'react';
import { ServicioEnDiario } from './ServicioEnDiario';
import { ChangedDiary } from '../../lib/rebuild-approval';
import { Button } from '../../components/ui/Button';
import { presentMoney } from '../../shared/rebuild-comparison';
import type { RebuildWorkspace } from '../../lib/rebuild-workspace';
import { confirmPosting, loadPosting, type PostingCommand, type PostingList } from '../../lib/rebuild-posting';
import { TablaEjercicio, Celda } from './TablaEjercicio';
import { ConciliacionComisiones } from './ConciliacionComisiones';
import { DesgloseComision } from './ComisionTransferencia';
import { DetallePoliza } from './ComprobanteDiario';

import { Decision, labels } from './DecisionDiario';

type Props={workspace:RebuildWorkspace;busy:boolean;refresh:()=>Promise<void>};
const status={prepare:'Propuesta',review:'Revisión',approve:'Aprobación',reject:'Devolución'};

export function RevisionDiario({w,x}:{w:RebuildWorkspace;x:PostingList}) {
  const p=x.pending;
  if(!p) return null;
  const d=p.detail;
  return <div className="space-y-2 border-l-4 border-indigo-300 pl-3">
    <h4 className="font-semibold">{labels[p.kind]} · {p.step==='review'?'Pendiente del titular':'Pendiente de revisión'}</h4>
    <p>{p.reason}</p>
    <p>Soporte · {w.documents.find(doc=>doc.id===p.document)?.label??'Verifica la vigencia en el expediente'}</p>
    <DetallePoliza x={x} d={d} documents={w.documents}/>
    {d.gain!==undefined && <p>Resultado a trasladar · {presentMoney(d.gain)} MXN</p>}
    {d.changes && <>
      <p>C se prepara a partir del corte A. B conserva su historial. Revisa cada traslado antes de confirmar.</p>
      <TablaEjercicio title="Traslados a C" rows={d.changes} columns={['Solicitud','Cuenta en B','Cuenta en A','Neto en MXN']}
        row={(item,i)=><tr key={i}><th scope="row">{item.packet.slice(0,8)}</th>
          <Celda label="Cuenta en B">{item.source}</Celda><Celda label="Cuenta en A">{item.destination}</Celda>
          <Celda label="Neto en MXN">{presentMoney(item.amount.toFixed(2))}</Celda></tr>} />
    </>}
  </div>;
}

export function DiarioVigente({workspace:w,busy,refresh}:Props) {
  const [data,setData]=useState<PostingList>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function run(cmd?:PostingCommand){
    if(lock.current || !mounted.current || busy) return;
    lock.current=true;setWorking(true);setError('');
    try {
      if(cmd && data) {
        const receipt=await confirmPosting(w,data,cmd);
        if(receipt.step==='approve') {
          for(const year of receipt.kind==='close'?[w.year,w.year+1]:[w.year])
            window.dispatchEvent(new CustomEvent('lp:exercise-activated',{detail:{company:w.company,year}}));
        }
        if(!mounted.current) return;
        setData(undefined);
        await refresh();
        if(!mounted.current || receipt.book!==w.activeBook) return;
      }
      const view=await loadPosting(w);
      if(mounted.current) setData(view);
    } catch (e) {
      if(mounted.current){
        setData(undefined);
        setError(e instanceof ChangedDiary?e.message:'Consulta de nuevo el diario. Comprueba el último acuse, el soporte y las autorizaciones antes de reintentar.');
        await refresh();
      }
    } finally {lock.current=false;if(mounted.current) setWorking(false);}
  }
  return <section aria-label="Diario vigente" className="min-w-0 space-y-2 rounded-xl border border-indigo-200 bg-white p-3 print:hidden">
    <h3 className="font-semibold">Diario vigente · Libro {w.recovery?'C':'B'} · Simulación {w.year}</h3>
    <p>El diario original y el expediente se conservan. Los informes oficiales están bloqueados.</p>
    <fieldset disabled={busy||working} className="min-w-0 space-y-3">
      <Button onClick={()=>void run()}>{data?'Actualizar diario':'Consultar diario vigente'}</Button>
      {working && <p role="status">Verificando el libro vigente…</p>}
      {error && <p role="alert">{error}</p>}
      {data && <>
        <p>Generación {data.generation} · Revisión {data.revision}</p>
        {data.alerts.map(alert=><p role="alert" key={alert}>{alert}</p>)}
        {data.valuationDue && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          {data.valuationIssue??'Antes de cerrar, completa la revisión documental y la valuación anual de cartera en USD.'}</p>}
        {data.valued && !data.closed && <p>Valuación aprobada. Queda cerrada la captura de comprobantes y pólizas.</p>}
        {!!data.taxAlerts?.length && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <strong>Cierre y recuperación bloqueados</strong>{data.taxAlerts.map(a=><p key={a}>{a}</p>)}
        </div>}
        {data.closed && <p role="status">Cierre contable registrado · Apertura {w.year+1} disponible para usuarios autorizados.</p>}
        <RevisionDiario w={w} x={data}/>
        {!data.closed && <ConciliacionComisiones key={data.revision} company={w.company} year={w.year}
          book={data.book} onApproved={()=>run()}/>}
        <Decision key={data.revision+'/'+data.digest} w={w} x={data} onConfirm={cmd=>void run(cmd)}/>
        {!!data.history.length && <details><summary>Historial del diario · {data.history.length}</summary>
          <ol className="divide-y">{data.history.map(h=><li className="wrap-anywhere py-2" key={h.request}>
            <strong>{h.revision} · {labels[h.kind]} · {status[h.step]}</strong> · {h.at.slice(0,10)}
            <p>{h.reason}</p><p>Acuse · {h.request}</p>
            {h.source && <p>{h.source.name} · {h.source.folio} · {h.source.uuid} · {h.source.total} {h.currency}</p>}
            {h.settlement && h.settlement.kind!=='standalone' && (h.settlement.kind==='group' ?
              h.settlement.items.map(i=><p key={i.invoice}>Factura {i.invoice} · Aplicación {presentMoney(i.amount)} · Saldo restante {presentMoney(i.after)} {h.currency} · Parcialidad {i.partial}</p>):
              <p>Aplicación a {h.settlement.invoice} · Saldo de la propuesta {presentMoney(h.settlement.after)} {h.currency}</p>)}
            {h.valuation && <p>Valuación de {h.valuation.items.length} facturas · TC {h.valuation.rate} · Efecto {presentMoney(h.valuation.fx)} MXN</p>}
            {h.settlement && h.settlement.kind!=='credit' && <p>Movimiento conciliado · {h.settlement.line}</p>}
            {h.mixedService && <ServicioEnDiario service={h.mixedService}/>}
            {h.settlement?.kind==='standalone' && h.settlement.vatBank && <p>Movimiento de IVA · {h.settlement.vatBank.line}</p>}
            {h.settlement?.kind==='standalone' && <p>Comisión bancaria independiente · {h.settlement.label}</p>}
            {h.settlement && 'fee' in h.settlement && h.settlement.fee &&
              <DesgloseComision fee={h.settlement.fee} documents={w.documents}/>}
            {h.currency==='USD' && <p>Tipo de cambio · {h.rate} MXN por USD</p>}
            <p>Soporte · {w.documents.find(d=>d.id===h.document)?.label??h.document}</p>
          </li>)}</ol>
        </details>}
      </>}
    </fieldset>
  </section>;
}
