import { useMemo, useState, type FormEvent } from 'react';
import { getButtonClasses } from '../../components/ui/Button';
import { CamposBancarios, pendingOptions, opcionesDistribucion, limitarDistribucion } from './CamposBancarios';
import { cashRequest, type CashAction, type CashRequest } from '../../lib/rebuild-cash';
import { transitKey, type RebuildCash, type RebuildComparison } from '../../shared/rebuild-comparison';

export { opcionesDistribucion, limitarDistribucion };

type Props = {
  model: RebuildComparison;
  evidence: { label: string; digest: string; month: number }[];
  execute: (request: CashRequest) => Promise<RebuildComparison>;
  onReceipt: (result: RebuildComparison) => void;
};
const titles: Record<CashAction,string> = {
  opening: 'Proponer apertura', record: 'Registrar línea bancaria', allocate: 'Distribuir movimientos',
  clearTransit: 'Identificar partida en tránsito', reviewOpening: 'Revisar apertura',
  reviewTransit: 'Revisar partida en tránsito', reviewGroup: 'Revisar distribución'
};
const openOptions: CashAction[] = ['opening','record','allocate','clearTransit'];
const reviewOptions: CashAction[] = ['reviewOpening','reviewGroup','reviewTransit'];

export function admiteSoporte(year: number, action: CashAction | 'bank', month: number) {
  if (!Number.isInteger(month)) return false;
  if (month >= year * 100 + 1 && month <= year * 100 + 12) return true;
  return month === (year - 1) * 100 + 12 &&
    ['bank','opening','reviewOpening','clearTransit','reviewTransit'].includes(action);
}

export function TrabajoBancario(props: Props) {
  const m = props.model;
  if (!m.simulation || !m.cash || m.permission === 'read') return null;
  if (m.sourceChanged) return <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">Actualiza el corte antes de preparar operaciones.</p>;
  // Cambiar de empresa, año, perfil o revisión descarta cualquier confirmación antigua.
  return <Capture key={[m.company,m.year,m.run,m.revision,m.permission].join('/')} {...props} cash={m.cash}/>;
}

function Capture({ model, cash, evidence, execute, onReceipt }: Props & { cash: RebuildCash }) {
  const review = model.permission === 'review';
  const options = review ? reviewOptions : openOptions;
  const [action,setAction] = useState<CashAction>(options[0]!);
  const [rows,setRows] = useState(0);
  const [firstLine,setFirstLine] = useState('');
  const [preview,setPreview] = useState<{ request: CashRequest; details: string[] }>();
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const supports = evidence
    .filter(p => admiteSoporte(model.year,action,p.month))
    .map(p => ({id:p.digest,label:p.label}));
  const banks = useMemo(()=>new Map(model.books.draft.accounts.filter(a => a.postable && a.bankId)
    .map(a => [a.id,a.code + ' · ' + a.name])),[model.books.draft.accounts]);
  const accounts = [...banks].filter(([id]) => action === 'opening'
    ? !cash.openings.some(o => o.accountId === id && o.status !== 'rejected')
    : cash.openings.some(o => o.accountId === id && o.status === 'approved'))
    .map(([id,label]) => ({ id,label }));
  const choices = useMemo(()=>action==='allocate'||action==='clearTransit'
    ? opcionesDistribucion(cash,banks) : {lines:[],movements:[]},[action,cash,banks]);
  const { lines,movements } = choices;
  const group = useMemo(()=>limitarDistribucion(choices,firstLine),[choices,firstLine]);
  const transits = cash.openings.filter(o => o.status === 'approved').flatMap(o => o.transit
    .filter(t => !cash.clearances?.some(c => c.status !== 'rejected' &&
      transitKey(c.opening,c.transitId) === transitKey(o.proposal,t.id)))
    .map(t => ({ id:transitKey(o.proposal,t.id), opening:o.proposal, transitId:t.id,
      label:[banks.get(o.accountId),t.id,t.amount,o.currency].join(' · ') })));
  const pending = review ? pendingOptions(cash,action,banks) : [];
  const unavailable = !supports.length ? 'Selecciona un soporte del ejercicio. Agrega un documento de ' + model.year + ' al expediente fiscal y actualiza el ejercicio.' :
    review && !pending.length ? 'Esta operación no tiene propuestas pendientes de revisión.' :
    action === 'opening' && !accounts.length ? 'No quedan cuentas disponibles para proponer una apertura.' :
    action === 'record' && !accounts.length ? 'Confirma la apertura de la cuenta para registrar una línea.' :
    action === 'allocate' && (!lines.length || !movements.length) ? 'Necesitas movimientos originales y líneas bancarias con saldo por aplicar.' :
    action === 'clearTransit' && (!lines.length || !transits.length) ? 'Necesitas una partida en tránsito y una línea bancaria disponible.' : '';

  function prepare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview || saving || unavailable) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const value = (name: string) => String(fd.get(name) ?? '').trim();
    const fields: Record<string,unknown> = {};
    const proof = value('evidence');
    if (!supports.some(p => p.id === proof)) {
      setError('Selecciona un documento vigente para esta operación.');
      return;
    }
    const accountId = value('accountId');
    const proposal = value('proposal');
    const details = Array.from(form.querySelectorAll('label:not([data-search])')).map(label => {
      const input = label.querySelector('input,select');
      const text = input instanceof HTMLSelectElement ? input.selectedOptions[0]?.text :
        input instanceof HTMLInputElement ? input.value : '';
      return label.firstChild?.textContent + ' · ' + text;
    });
    if (review) {
      fields.proposal = proposal;
      fields.decision = value('decision');
      if (action === 'reviewOpening') {
        const entry = cash.openings.find(o => o.proposal === proposal)!;
        fields.accountId = entry.accountId;
        details.push('Saldo bancario ' + entry.bankBalance + ' ' + entry.currency);
        for (const t of entry.transit) details.push(t.id + ' · ' + t.amount + ' ' + entry.currency);
      }
      if (action === 'reviewGroup') {
        const group = cash.groups.find(g => g.proposal === proposal)!;
        details.push(group.reason ?? '');
        for (const p of group.parts) {
          const l = cash.lines.find(row => row.id === p.line)!;
          const m = cash.movements.find(row => row.id === p.movement)!;
          details.push([l.date,l.sourceKey,m.journal,m.id,p.nominal,l.currency,'×',p.rate,'=',p.mxn,'MXN',
            '· Pendiente sin reservar',m.remaining,'MXN'].join(' '));
        }
      }
      if (action === 'reviewTransit') {
        const clearance = cash.clearances?.find(c => c.proposal === proposal);
        details.push(clearance?.reason ?? '', 'Esta operación no crea una póliza nueva.');
      }
    } else if (action === 'record' || action === 'opening') {
      fields.accountId = accountId;
      fields.date = value('date');
      fields.currency = model.books.draft.accounts.find(a => a.id === accountId)?.currency;
      if (action === 'record') {
        fields.amount = value('amount');
        fields.sourceKey = value('sourceKey');
      } else {
        for (const key of ['nominal','bankBalance','mxn','rate']) fields[key] = value(key);
        fields.transit = Array.from({ length: rows },(_,i) =>
          ({ id:value('id'+i), amount:value('amount'+i), evidence:value('proof'+i) }));
      }
    } else if (action === 'clearTransit') {
      const chosen = transits.find(t => t.id === value('item'))!;
      fields.opening = chosen.opening;
      fields.transitId = chosen.transitId;
      fields.line = value('line');
    } else {
      const parts = Array.from({ length: rows+1 },(_,i) => ({
        line:value('line'+i), movement:value('movement'+i), nominal:value('nominal'+i),
        rate:value('rate'+i), mxn:value('mxn'+i)
      }));
      if (firstLine!==parts[0]?.line || parts.some(p => !group.lines.some(l=>l.id===p.line) ||
        !group.movements.some(m=>m.id===p.movement))) {
        setError('Selecciona movimientos y partidas disponibles de la misma cuenta y sentido.');
        return;
      }
      fields.parts = parts;
    }
    if (value('reason')) fields.reason = value('reason');
    try {
      setError('');
      setPreview({ request:cashRequest(model,action,proof,fields), details });
    } catch (err) { setError(err instanceof Error ? err.message : 'Revisa los datos.'); }
  }
  async function confirm() {
    if (saving || !preview) return;
    setError('');
    setSaving(true);
    try {
      const result = await execute(preview.request);
      onReceipt(result);
      setPreview(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo verificar la operación. Comprueba el acuse.');
    } finally { setSaving(false); }
  }
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700" aria-label="Operaciones bancarias del borrador">
    <h3 className="text-sm font-bold text-slate-900">{review ? 'Revisión del despacho' : 'Preparación bancaria'} · {model.year}</h3>
    <p className="text-slate-600">Simulación · {model.company} · Libro B · Revisión {model.revision}</p>
    <form onSubmit={prepare} hidden={!!preview} className="space-y-2.5">
      <label className="block font-medium text-slate-700">Operación<select className="erp-select-standalone mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" name="operation" value={action} onChange={e => {
        setAction(e.target.value as CashAction); setRows(0); setFirstLine(''); setError('');
      }}>{options.map(o => <option key={o} value={o}>{titles[o]}</option>)}</select></label>
      {unavailable && <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{unavailable}</p>}
      <CamposBancarios key={action} year={model.year} preview={!!preview} {...{action,review,unavailable,pending,accounts,supports,
        rows,setRows,transits,lines,firstLine,setFirstLine,group}}/>
    </form>
    {preview && <section aria-label="Confirmación" aria-busy={saving} className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-slate-800">
      <h4 className="text-sm font-bold text-slate-900">{titles[action]} · Solo libro B</h4>
      <ul className="space-y-1">{preview.details.map((d,i)=><li key={i}>{d}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={getButtonClasses('secondary', 'sm')} disabled={saving} onClick={()=>{setPreview(undefined);setError('');}}>Volver</button>
        <button type="button" className={getButtonClasses('primary', 'sm')} disabled={saving} onClick={()=>void confirm()}>
          {saving ? 'Guardando…' : 'Confirmar en el borrador'}</button>
      </div>
    </section>}
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">{error}</p>}
  </section>;
}
