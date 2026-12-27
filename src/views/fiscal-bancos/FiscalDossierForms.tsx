import { useState } from 'react';
import { getButtonClasses } from '../../components/ui';
import { currentDocuments, kinds, nextMonth, summarizeFolio, validateApproval, validateEvidence,
  type Dossier, type DossierCommand, type Evidence } from '../../shared/fiscal-dossier';
import { readPdf } from '../../lib/fiscal-dossier';
import { c201, c216, c27 } from '../../components/ui/cls';

export const money = (n: number) => (n / 100).toLocaleString('es-MX',{style:'currency',currency:'MXN'});
const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
const selectClass = `${inputClass} erp-select-standalone`;
const grid = 'grid gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3';
const value = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
function cents(raw: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) throw new Error('Indique importes positivos o cero, sin comas y con hasta dos decimales.');
  return Math.round(Number(raw)*100);
}
export function parseConceptLine(line: string, declaration: boolean): Evidence['concepts'][number] {
  const [code, amount, ...extras] = line.trim().split(/\s+/);
  if (!code || !amount || (extras.length && (!declaration || extras.length !== 3)))
    throw new Error('Use clave e importe. En la declaración puede agregar saldo a favor, actualización y recargos, en ese orden.');
  const base = { code:code.toUpperCase(), cents:cents(amount) };
  if (!extras.length) return base;
  return { ...base, favor:cents(extras[0]!), update:cents(extras[1]!), surcharge:cents(extras[2]!) };
}

function field(label: string, name: string, defaultValue = '', type = 'text') {
  return <label className={c201}>{label}<input className={inputClass} name={name} type={type} defaultValue={defaultValue} required /></label>;
}
type Props = { dossier: Dossier; month: number; run: (operation: () => Promise<DossierCommand>) => void };

export function EvidenceForm({ dossier, rfc, run }: Props & { rfc: string }) {
  const [kind,setKind] = useState<Evidence['kind']>('declaration');
  const [source, selectSource] = useState('');
  const active = currentDocuments(dossier.documents);
  const versions = active.filter(d => d.kind === kind);
  const acknowledgments = new Set(active.filter(d => d.kind === 'ack').map(d => d.folio));
  const options = active.filter(d => d.kind === 'declaration' && d.rfc === rfc && !acknowledgments.has(d.folio));
  const selected = kind === 'ack' ? options.find(d => d.id === source) : undefined;
  const payment = kind === 'receipt';
  return <form className={grid} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      const file = form.get('original') as File;
      const concepts = value(form,'concepts').split(/\r?\n/).filter(line => line.trim())
        .map(line => parseConceptLine(line,kind === 'declaration'));
      const data: Evidence = {
        kind, name:file.name, rfc:value(form,'rfc').toUpperCase(), folio:value(form,'folio').toUpperCase(),
        replaces:value(form,'replaces'), reason:value(form,'reason'), concepts,
        filedOn:value(form,'filedOn'), paidOn:value(form,'paidOn'), reference:value(form,'reference').toUpperCase(),
        update:cents(value(form,'update') || '0'), surcharge:cents(value(form,'surcharge') || '0')
      };
      validateEvidence(data,rfc,dossier.documents);
      return { action:'upload', data, pdf:await readPdf(file) };
    });
  }}>
    <label className={c201}>Tipo de documento<select className={selectClass} value={kind} onChange={e => {
      selectSource('');
      setKind(e.target.value as Evidence['kind']);
    }}>
      {Object.entries(kinds).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    {kind === 'ack' && options.length > 0 && <label className={`${c201} min-w-0 sm:col-span-2`}>
      Declaración pendiente de acuse
      <select className={selectClass} value={selected?.id ?? ''} onChange={e => selectSource(e.target.value)}>
        <option value="">Capturar folio y fecha manualmente</option>
        {options.map(d => <option key={d.id} value={d.id}>{d.folio} · {d.filedOn}</option>)}
      </select>
    </label>}
    {kind === 'ack' && <p className="col-span-full leading-relaxed text-slate-700">
      Verifica el RFC, el periodo, el folio y la fecha en el acuse.
      {selected && ' Si la fecha es distinta, usa la captura manual.'}
    </p>}
    {field('RFC impreso en el documento','rfc')}
    <label className={c201}>Folio de la declaración
      <input key={source} className={`${inputClass} read-only:bg-slate-100`} name="folio" required
        defaultValue={selected?.folio} readOnly={!!selected} />
    </label>
    {(kind === 'declaration' || kind === 'ack') && <label className={c201}>Fecha de presentación en el SAT
      <input key={source} className={`${inputClass} read-only:bg-slate-100`} name="filedOn" type="date" required
        defaultValue={selected?.filedOn} readOnly={!!selected} />
    </label>}
    <label key={kind + ':' + source} className={`${c201} min-w-0`}>Original PDF · hasta 6 MB<input className={inputClass} name="original" type="file" accept=".pdf,application/pdf" required /></label>
    {!selected && <label className={c201}>Versión anterior<select className={selectClass} key={kind} name="replaces">
      <option value="">Documento adicional</option>
      {versions.map(row => <option key={row.id} value={row.id}>{row.folio} · {row.name}</option>)}
    </select></label>}
    {field(selected ? 'Motivo de la carga' : 'Motivo de la carga o sustitución','reason')}
    {(payment || kind === 'declaration') && <label className={c216}>
      {payment ? 'Principal pagado por obligación' : 'Importes declarados por obligación'} en MXN
      <textarea className={`${inputClass} font-mono`} rows={3} name="concepts" required
        placeholder={payment ? 'IVA-RET 100.00\nISR 300.00' : 'IVA-RET 0.00\nIVA 0.00 1250.00 0.00 0.00\nISR 300.00 0.00 1.00 4.00'} />
      <span className="mt-1 block font-normal text-slate-600">
        Una línea por obligación con clave e importe a cargo. Use IVA-RET para retenciones e IVA para el impuesto propio.
        {!payment && ' Para desglosar, agregue tres importes en orden de saldo a favor, actualización y recargos. Escriba 0 donde no aplique.'}
      </span>
    </label>}
    {payment && <>
      {field('Fecha efectiva de pago','paidOn','','date')}
      {field('Referencia bancaria única','reference')}
      {field('Actualización','update','0')}
      {field('Recargos','surcharge','0')}
    </>}
    <p className="col-span-full text-xs leading-relaxed text-slate-600">{kind === 'ack' ? 'El acuse acredita la presentación. Adjunta el recibo bancario por separado para revisar el pago.' :
        'Coteja el original con los datos capturados. Se conservan el archivo y sus versiones. El pago se valida por separado.'}</p>
    <button className={getButtonClasses('primary', 'sm', 'justify-self-start self-end')}>Adjuntar al expediente</button>
  </form>;
}

export function ApprovalForm({ dossier, month, folio, book, run }: Props & { folio: string; book: number }) {
  const f = summarizeFolio(dossier.documents,folio,book);
  const previous = dossier.reviews[0];
  if (!dossier.canApprove || !f.ack || f.declaration?.filedOn !== f.ack.filedOn || f.declared === undefined) return null;
  return <details className="rounded-xl border border-blue-200 bg-white p-3">
    <summary className="cursor-pointer text-xs font-semibold text-blue-800">Revisar entero y aplicación del folio <span className="font-mono">{folio}</span></summary>
    <form className={`${grid} mt-2.5`} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      run(async () => {
        const data = { folio, previous:previous?.id ?? '', documents:f.documents, book,
          validated:cents(value(form,'validated')), deferred:cents(value(form,'deferred')), origins:value(form,'origins'), reason:value(form,'reason'),
          credit:cents(value(form,'credit')), expense:cents(value(form,'expense')) };
        validateApproval(data,dossier,month);
        return { action:'approve',data };
      });
    }}>
      <p className="col-span-full text-xs leading-relaxed text-slate-600">Destino <span className={c27}>{nextMonth(month)}</span> · Retención en libros <span className={c27}>{money(book)}</span> · Principal documentado <span className={c27}>{money(f.paid)}</span>.
        {previous && ' Esta revisión sustituye la aplicación completa del mes de origen, incluida la de otro folio.'}
        {' '}En caso de diferencia, pago parcial o extemporáneo, documente el criterio fiscal. Deje en cero lo pendiente de resolver.</p>
      {field('Principal validado en banco','validated')}
      {field('Saldo disponible del origen en 119-01-002','deferred')}
      {field('Aplicar como acreditable','credit','0')}
      {field('Llevar a no acreditable','expense','0')}
      <label className={c216}>UUID, póliza, complemento y movimiento bancario de origen
        <textarea required className={`${inputClass} font-mono`} name="origins" minLength={5} maxLength={4000} /></label>
      <label className={c216}>Dictamen, diferencias y procedencia del periodo
        <textarea required className={inputClass} name="reason" minLength={12} maxLength={500} /></label>
      <label className="col-span-full flex items-start gap-2 text-xs text-slate-700"><input required type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-700" /><span>Cotejé declaración, acuse, banco y saldo por origen. Confirmo que el importe procede en el destino y que no se acreditó antes.</span></label>
      <button className={getButtonClasses('primary', 'sm', 'justify-self-start self-end')}>Aprobar revisión y aplicación</button>
    </form>
  </details>;
}
