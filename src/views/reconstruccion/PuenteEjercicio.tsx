import { useState } from 'react';
import { getButtonClasses } from '../../components/ui/Button';
import { OriginalBancario } from '../../components/OriginalBancario';
import { Celda, TablaEjercicio } from './TablaEjercicio';
import type { RebuildWorkspace, WorkspaceCommand } from '../../lib/rebuild-workspace';
import { presentMoney } from '../../shared/rebuild-comparison';

type Statement = RebuildWorkspace['statements'][number];
type Props = {
  workspace: RebuildWorkspace;
  prepare: (value: { command: WorkspaceCommand; description: string; items: string[] }) => void;
};
const statuses = { received:'Recibido', review:'Por revisar', verified:'Verificado', withdrawn:'Retirado' };
const limit = 100;
const versionKey = (row: Statement) => row.statement + '/' + row.version;

function accountLabel(workspace: RebuildWorkspace, statement: Statement) {
  const bank = workspace.banks.find(b => b.bankId === statement.bankId);
  const account = workspace.model?.books.draft.accounts.find(a => a.id === statement.accountId &&
    a.bankId === statement.bankId && a.isBank && a.currency === statement.currency);
  const title = bank ? bank.bank + ' •' + bank.last4 : account ? account.code + ' · ' + account.name : 'Cuenta por identificar';
  return [
    title.endsWith(' ' + statement.currency) ? title : title + ' · ' + statement.currency,
    statement.from + ' a ' + statement.to, 'Versión ' + statement.version, statuses[statement.status]
  ].join(' · ');
}

export function PuenteEjercicio({ workspace,prepare }: Props) {
  const [selected,setSelected] = useState('');
  const { statements } = workspace;
  const source = statements.find(row => versionKey(row) === selected) ?? statements[0];
  if (!source) return <p className="text-xs text-slate-600">Sin estados disponibles de LibreCarga para este ejercicio.</p>;
  return <section className="min-w-0 space-y-2 text-xs text-slate-700" aria-label="Estados bancarios de LibreCarga">
    <h3 className="text-sm font-bold text-slate-900">Estados bancarios de LibreCarga · {statements.length}</h3>
    <p className="text-slate-600">Con el enlace habilitado se reciben estados incluso con los envíos contables en pausa. El acuse de entrega
      no concilia movimientos ni genera pólizas.</p>
    <label className="block font-medium text-slate-700">Consultar estado<select className="erp-select-standalone mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={versionKey(source)} onChange={event => setSelected(event.target.value)}>
      {statements.map((row,i) => <option key={versionKey(row)} value={versionKey(row)}>Estado {i+1} · {accountLabel(workspace,row)}</option>)}
    </select></label>
    <p className="text-slate-600 sm:hidden">{accountLabel(workspace,source)}</p>
    <Lineas key={[source.statement,source.version,source.support].join('/')}
      workspace={workspace} source={source} prepare={prepare} />
  </section>;
}

function Lineas({ workspace,source,prepare }: Props & { source: Statement }) {
  const [ids,setIds] = useState<string[]>([]);
  const [showPdf,setShowPdf] = useState(false);
  const { model, permission, blocked } = workspace;
  const account = model?.books.draft.accounts.find(a => a.bankId === source.bankId && a.id === source.accountId &&
    a.isBank && a.postable && a.currency === source.currency);
  const opened = account && model?.cash?.openings.some(o => o.accountId === account.id && o.status === 'approved');
  const allowed = !blocked && !workspace.frozen && !model?.sourceChanged && permission === 'prepare' && opened &&
    source.canImport && !source.reason && !source.needsReview && source.status === 'verified';
  const lines = source.status === 'verified' ? source.lines : [];
  const previous = source.previous ?? [];
  const byId = new Map(lines.map(line => [line.id,line]));
  const chosen = lines.flatMap((row,index) =>
    !row.imported && ids.includes(row.id) ? [{...row,number:index+1}] : []);
  const reason = source.reason ?? (source.status === 'withdrawn' ? 'LibreCarga retiró este estado.' :
    source.status !== 'verified' ? 'Espera la verificación de la lectura en LibreCarga.' :
    source.needsReview ? 'Revisa la versión del estado con Tesorería.' : null);
  function review() {
    if (!allowed || !account || !chosen.length || chosen.length > limit) return;
    prepare({
      command:{ action:'import',request:crypto.randomUUID(),statementId:source.statement,
        version:source.version,accountId:account.id,lines:chosen.map(row => row.id) },
      description:'Incorporar ' + (chosen.length === 1 ? '1 línea' : chosen.length + ' líneas') +
        ' a ' + account.code + ' · ' + accountLabel(workspace,source),
      items:chosen.map(row => ['Línea '+row.number,row.date,row.reference,presentMoney(row.amount),source.currency,'Página ' + row.page].join(' · '))
    });
  }
  return <>
    {source.receipt && <>
      <button type="button" className={getButtonClasses('secondary', 'sm')} aria-expanded={showPdf} onClick={() => setShowPdf(!showPdf)}>
        {showPdf ? 'Ocultar PDF bancario' : 'Verificar PDF bancario'}
      </button>
      {showPdf && <OriginalBancario item={source.receipt} scope={{company:workspace.company,
        account:source.bankId,year:workspace.year,month:source.from.startsWith(workspace.year+'-') ? Number(source.from.slice(5,7)) : 1}} />}
    </>}
    <p className="text-slate-600">{account ? 'Auxiliar de B · ' + account.code : 'Sin auxiliar correspondiente en B'}
      {source.status === 'verified' && !previous.length && <> · Líneas incorporadas · {lines.filter(row => row.imported).length} de {lines.length}</>}</p>
    {previous.length > 0 && <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      <p className="font-medium">El borrador conserva {previous.length === 1 ? '1 línea anterior' : previous.length + ' líneas anteriores'}.</p>
      <ol className="max-h-40 list-inside list-decimal overflow-y-auto font-mono text-[11px]">
        {previous.map(p => {
          const now = byId.get(p.id);
          return <li key={p.id}>Versión {p.version} · {p.date} · {presentMoney(p.amount)} {source.currency}
            {source.status === 'verified' && (now
              ? ' → Versión ' + source.version + ' · ' + now.date + ' · ' + presentMoney(now.amount) + ' ' + source.currency
              : ' · Sin la misma referencia en la versión actual')}</li>;
        })}
      </ol>
    </div>}
    {reason ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">{reason}</p> :
      !opened && <p className="text-slate-600">Primero acredita la cuenta y confirma su apertura en B.</p>}
    {allowed && <p className="text-slate-600">Selecciona hasta {limit} líneas. Incorporarlas al borrador deja la distribución y la revisión pendientes.</p>}
    <TablaEjercicio title="Líneas del estado seleccionado" hideTitle rows={lines}
      columns={['Línea','Fecha','Referencia','Página','Importe (' + source.currency + ')','En el borrador']}
      row={(row,index) => <tr key={row.id}>
        <th scope="row" className="font-mono tabular-nums"><span className="font-sans sm:hidden">Línea </span>{index+1}</th>
        <Celda label="Fecha"><span className="font-mono tabular-nums">{row.date}</span></Celda><Celda label="Referencia">{row.reference || 'Sin referencia'}</Celda>
        <Celda label="Página"><span className="font-mono tabular-nums">{row.page}</span></Celda>
        <Celda label={'Importe (' + source.currency + ')'}><span className="font-mono tabular-nums">{presentMoney(row.amount)}</span></Celda>
        <Celda label="En el borrador">{row.imported ? 'Incorporada' : previous.length ? 'Revisar versión' : !allowed ? 'Pendiente' :
          <input type="checkbox" className="ml-auto h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700" aria-label={'Incorporar línea ' + (index+1) + ' · Página ' + row.page + ' · ' + row.date + ' · ' + row.reference + ' · ' + row.amount + ' ' + source.currency}
            checked={ids.includes(row.id)} disabled={ids.length >= limit && !ids.includes(row.id)}
            onChange={event => setIds(event.target.checked ? [...ids,row.id] : ids.filter(id => id !== row.id))} />}</Celda>
      </tr>} />
    {allowed && <button type="button" className={getButtonClasses('primary', 'sm')} disabled={!chosen.length} onClick={review}>
      Revisar incorporación · {chosen.length === 1 ? '1 línea' : chosen.length + ' líneas'}
    </button>}
  </>;
}
