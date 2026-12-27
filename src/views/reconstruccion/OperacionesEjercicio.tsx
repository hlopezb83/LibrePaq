import { useState, type FormEvent } from 'react';
import { getButtonClasses } from '../../components/ui/Button';
import type { RebuildDocument, RebuildWorkspace, WorkspaceCommand } from '../../lib/rebuild-workspace';
import { PuenteEjercicio } from './PuenteEjercicio';

const field = 'mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900';
const sel = field + ' erp-select-standalone';

type Preview = { command: WorkspaceCommand; description: string; items?: string[] };
type Props = {
  workspace: RebuildWorkspace;
  supports: RebuildDocument[];
  send: (command: WorkspaceCommand) => Promise<unknown>;
};
type Bank = RebuildWorkspace['banks'][number];

function bankLabel(bank: Bank) {
  return bank.bank + ' •' + bank.last4 + ' · ' + bank.currency;
}

export function OperacionesEjercicio({ workspace, supports, send }: Props) {
  const [preview,setPreview] = useState<Preview>();
  const [error,setError] = useState('');
  const { model, year, permission } = workspace;
  const editable = !workspace.blocked && !workspace.frozen && !model?.sourceChanged && permission !== 'read';
  async function confirm() {
    if (!preview) return;
    setError('');
    try {
      await send(preview.command);
      setPreview(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Actualiza el ejercicio para revisar la operación.');
    }
  }
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700" aria-label="Preparación del ejercicio">
    <div className="space-y-2" hidden={!!preview}>
      {!model && editable && permission === 'prepare' && <>
        <h3 className="text-sm font-bold text-slate-900">Iniciar reconstrucción</h3>
        <p className="text-slate-600">El corte conserva las pólizas y el catálogo del ejercicio en A. B tendrá auxiliares bancarios propios.</p>
        <button type="button" className={getButtonClasses('primary', 'sm')} onClick={() => setPreview({
          command:{action:'start',request:crypto.randomUUID()},
          description:'Crear el corte de ' + year + ' y su borrador independiente.'
        })}>Preparar corte del ejercicio</button>
      </>}
      {model && <PuenteEjercicio workspace={workspace} prepare={setPreview} />}
      {model && editable && permission === 'review' && <Catalogo workspace={workspace} supports={supports} prepare={setPreview} />}
      {model && editable && !supports.length && <p className="text-slate-600">Para acreditar cuentas, aperturas o distribuciones agrega un soporte
        vigente al expediente fiscal. Para incorporar líneas verificadas usa el estado recibido de LibreCarga sin volver a cargarlo.</p>}
    </div>
    {editable && preview && <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-slate-800">
      <h3 className="text-sm font-bold text-slate-900">Confirmar en el borrador · {year}</h3>
      <p>{preview.description}</p>
      {preview.items && <ol className="max-h-72 list-inside list-decimal space-y-0.5 overflow-auto font-mono text-[11px]">
        {preview.items.map((item,index) => <li key={index}>{item}</li>)}
      </ol>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={getButtonClasses('secondary', 'sm')} onClick={() => {setPreview(undefined);setError('');}}>Volver</button>
        <button type="button" className={getButtonClasses('primary', 'sm')} onClick={() => void confirm()}>Confirmar en el borrador</button>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-800">{error}</p>}
    </div>}
  </section>;
}

function Catalogo({ workspace, supports, prepare }: Omit<Props,'send'> & { prepare: (p: Preview) => void }) {
  const { banks, model, year } = workspace;
  const [since,setSince] = useState('');
  if (!model) return null;
  const accounts = model.books.draft.accounts;
  const pending = banks.filter(b => !accounts.some(a => a.bankId === b.bankId));
  const available = pending.filter(b => banks.filter(other =>
    other.bankId === b.bankId || bankLabel(other).toUpperCase() === bankLabel(b).toUpperCase()).length === 1);
  // La identidad del auxiliar es propia de B. Los números de A no reservan códigos.
  const codes = Array.from({length:Math.max(5,banks.length)},(_,i) => '102-01-' + String(i+1).padStart(3,'0'))
    .filter(code => !accounts.some(a => a.code === code));
  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const bank = available.find(b => b.bankId === data.get('bankId'));
    const code = codes.find(c => c === data.get('code'));
    const proof = supports.find(d => d.id === data.get('document'));
    const until = String(data.get('validTo') || '');
    if (!proof || !code || !bank || !since || (until && until < since)) return;
    prepare({
      command: { action:'bank',request:crypto.randomUUID(),code,bankId:bank.bankId,validFrom:since,
        ...(until ? {validTo:until} : {}),evidence:proof.digest },
      description:[code,bankLabel(bank),'Desde ' + since,until ? 'Hasta ' + until : 'Sin fecha final',proof.label].join(' · ')
    });
  }
  return <>
    <h3 className="border-t border-slate-200 pt-3 text-sm font-bold text-slate-900">Catálogo bancario del borrador</h3>
    {!banks.length ? <p className="text-slate-600">Sin cuentas vigentes de LibreCarga. Verifica el enlace y el catálogo de origen.</p> :
      !pending.length && <p className="text-slate-600">Ya se incorporaron todas las cuentas disponibles.</p>}
    {available.length !== pending.length && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">Solicita a Tesorería aclarar las identidades duplicadas en LibreCarga.</p>}
    {available.length > 0 && supports.length > 0 && <form onSubmit={review} className="space-y-3">
      <p className="text-slate-600">Verifica el titular, la cuenta completa y la moneda en el original. Los códigos se asignan de nuevo en B.</p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="block font-medium text-slate-700">Cuenta de LibreCarga<select className={sel} name="bankId" defaultValue="" required>
          <option value="" disabled>Selecciona una cuenta real</option>
          {available.map(b => <option key={b.bankId} value={b.bankId}>{bankLabel(b)}</option>)}
        </select></label>
        <label className="block font-medium text-slate-700">Código en B<select className={sel} name="code" defaultValue="" required>
          <option value="" disabled>Selecciona un código</option>
          {codes.map(code => <option key={code}>{code}</option>)}
        </select></label>
        <label className="block font-medium text-slate-700">Vigente desde<input className={field} name="validFrom" type="date" required max={year+'-12-31'} value={since}
          onChange={e => setSince(e.target.value)} /></label>
        <label className="block font-medium text-slate-700">Vigente hasta (opcional)<input className={field} name="validTo" type="date" min={since > year+'-01-01' ? since : year+'-01-01'} /></label>
      </div>
      <label className="block font-medium text-slate-700">Soporte de la cuenta<select className={sel} name="document" defaultValue="" required>
        <option value="" disabled>Selecciona un original del expediente</option>
        {supports.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select></label>
      <button type="submit" className={getButtonClasses('primary', 'sm')}>Revisar alta de cuenta</button>
    </form>}
  </>;
}
