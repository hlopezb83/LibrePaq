import { mandateAccounts, mandateInput, parseMandateRows } from '../../lib/rebuild-mandate-input';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { previewNext, type NextDetail, type NextDiary } from '../../lib/rebuild-next';
import { cents } from '../../lib/rebuild-fx';
import { formatAmount } from '../../shared/rebuild-comparison';
import { TablaEjercicio, Celda } from './TablaEjercicio';

export const mandateLabel='Fondos de terceros · ensayo';
export function DetalleEncargos({x,d}:{x:NextDiary;d:NextDetail}) {
  const rows=d.mandates!;
  const code=(id:string)=>x.accounts.find(a=>a.id===id)?.code;
  const total=rows.reduce((s,o)=>s+cents(o.mxn),0n);
  return <>
    <p>{rows.length} encargos · {2*rows.length} pólizas · Recepciones y entregas por {formatAmount(total)} MXN de cada lado.</p>
    <p>Cada recepción carga el banco y abona el pasivo. Cada entrega carga el mismo pasivo y abona el banco de pago.</p>
    <TablaEjercicio title="Instrucciones del soporte" showCount rows={rows}
      columns={['Folio y fecha','Cliente y cobro','Proveedor y pago','Pasivo','Importe','TC','Valor MXN']} row={o=>
        <tr key={o.ref}><th scope="row">{o.ref} · {o.date}</th>
          <Celda label="Cliente y cobro"><span>{o.client} · {code(o.depositBank.account)}<br/>{o.deposit}</span></Celda>
          <Celda label="Proveedor y pago"><span>{o.supplier} · {code(o.payoutBank.account)}<br/>{o.payout}</span></Celda>
          <Celda label="Pasivo">{code(o.account)}</Celda><Celda label="Importe">{o.amount} {o.currency}</Celda>
          <Celda label="TC">{o.rate}</Celda><Celda label="Valor MXN">{o.mxn}</Celda></tr>}/>
  </>;
}

export function EncargosApertura({x,plan,onChange}:{x:NextDiary;plan?:NextDetail;onChange:(d?:NextDetail)=>void}) {
  const [doc,setDoc]=useState('');
  const [text,setText]=useState('');
  const [checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [query,setQuery]=useState('');
  const capture=x.capturable?.includes(doc);
  const month=x.documents.find(d=>d.id===doc)?.month;
  const accounts=mandateAccounts(x);
  function reset() {setChecked(false);setError('');onChange();}
  async function preview() {
    setError('');
    let rows;
    if(capture) {
      if(!checked) return;
      try {rows=mandateInput(x,doc,parseMandateRows(x,text)).orders;}
      catch(e) {setError(e instanceof Error?e.message:'Verifica los renglones de la relación.');return;}
    }
    setBusy(true);
    try {onChange(await previewNext(x,{manifest:doc,orders:rows}));}
    catch {setError('Actualiza el diario y revisa si cambió el soporte o ya se utilizó un folio o renglón.');onChange();}
    finally {setBusy(false);}
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2.5 text-xs text-slate-700">
    <p className="text-slate-600">Solo encargos documentados de terceros nacionales que no sean socios, sin comisión, con recepción y entrega el mismo día y en la misma moneda.</p>
    <label className="block font-medium text-slate-700">Relación del expediente
      <select className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" name="nextManifest" value={doc}
        onChange={e=>{setDoc(e.target.value);setText('');setQuery('');reset();}}>
        <option value="">Selecciona una relación</option>
        {x.documents.filter(d=>x.manifests?.includes(d.id) || x.capturable?.includes(d.id)).map(d=>
          <option value={d.id} key={d.id}>{d.label}</option>)}
      </select>
    </label>
    {capture && !plan && <>
      <p className="text-slate-600">Agrega la relación como soporte en el expediente fiscal. Copia y pega hasta 30 filas desde Excel u otra hoja de cálculo (sin encabezados), conservando el orden de columnas separado por tabuladores.</p>
      <details className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <summary className="cursor-pointer font-semibold text-slate-700">Consultar identificadores del mes y auxiliares</summary>
        <p className="mt-1.5 font-mono text-[11px] text-slate-600">{accounts.map(a=>a.code+' · '+a.name).join(' / ')}</p>
        <label className="mt-2 block font-medium text-slate-700">Buscar por importe, fecha, banco o referencia
          <input className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={query} onChange={e=>setQuery(e.target.value)}/>
        </label>
        <TablaEjercicio key={query} title="Renglones disponibles del mes" columns={['Movimiento','Identificador para copiar']}
          rows={x.bankLines.filter(b=>Number(b.date.slice(0,7).replace('-',''))===month &&
            (b.label+' '+b.line+' '+b.amount).toLowerCase().includes(query.toLowerCase().trim()))}
          row={b=><tr key={b.line}><th scope="row">{b.label}</th><Celda label="Identificador para copiar">
            <code className="select-all font-mono text-[11px] text-slate-600">{b.line}</code></Celda></tr>}/>
      </details>
      <label className="block font-medium text-slate-700">Folio, cliente, proveedor, fecha (AAAA-MM-DD), moneda, importe (0.00), TC, ID del abono, ID del cargo y código del pasivo
        <textarea name="mandateTSV" className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 placeholder:text-slate-400" rows={5}
          placeholder="Pega las columnas separadas por tabulador desde Excel (sin encabezado)…"
          spellCheck={false} maxLength={32000} value={text} onChange={e=>{setText(e.target.value);reset();}}/>
      </label>
      <label className="flex items-start gap-2 text-xs text-slate-700">
        <input name="mandateChecked" type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-700 accent-blue-700" checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        {' '}Cotejé cada instrucción con el soporte y ambos movimientos. No asigné pares solo por el importe.
      </label>
    </>}
    {capture && plan?<Button onClick={reset}>Corregir instrucciones</Button>:
      <Button disabled={!doc || busy || !!plan || (!!capture && (!checked || !text.trim()))} onClick={()=>void preview()}>Revisar instrucciones</Button>}
    {busy && <p role="status" className="text-slate-600">Verificando soportes y movimientos…</p>}
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-800">{error}</p>}
    {plan && <DetalleEncargos x={x} d={plan}/>}
  </fieldset>;
}
