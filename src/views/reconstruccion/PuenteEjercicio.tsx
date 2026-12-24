import { useState } from 'react';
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
  if (!source) return <p>Sin estados disponibles de LibreCarga para este ejercicio.</p>;
  return <section className="min-w-0 space-y-2" aria-label="Estados bancarios de LibreCarga">
    <h3 className="font-semibold">Estados bancarios de LibreCarga · {statements.length}</h3>
    <p>Con el enlace habilitado se reciben estados incluso con los envíos contables en pausa. El acuse de entrega
      no concilia movimientos ni genera pólizas.</p>
    <label>Consultar estado<select value={versionKey(source)} onChange={event => setSelected(event.target.value)}>
      {statements.map((row,i) => <option key={versionKey(row)} value={versionKey(row)}>Estado {i+1} · {accountLabel(workspace,row)}</option>)}
    </select></label>
    <p className="sm:hidden">{accountLabel(workspace,source)}</p>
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
      <button type="button" aria-expanded={showPdf} onClick={() => setShowPdf(!showPdf)}>
        {showPdf ? 'Ocultar PDF bancario' : 'Verificar PDF bancario'}
      </button>
      {showPdf && <OriginalBancario item={source.receipt} scope={{company:workspace.company,
        account:source.bankId,year:workspace.year,month:source.from.startsWith(workspace.year+'-') ? Number(source.from.slice(5,7)) : 1}} />}
    </>}
    <p>{account ? 'Auxiliar de B · ' + account.code : 'Sin auxiliar correspondiente en B'}
      {source.status === 'verified' && !previous.length && <> · Líneas incorporadas · {lines.filter(row => row.imported).length} de {lines.length}</>}</p>
    {previous.length > 0 && <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-amber-950">
      <p className="font-medium">El borrador conserva {previous.length === 1 ? '1 línea anterior' : previous.length + ' líneas anteriores'}.</p>
      <ol className="max-h-40 list-inside list-decimal overflow-y-auto">
        {previous.map(p => {
          const now = byId.get(p.id);
          return <li key={p.id}>Versión {p.version} · {p.date} · {presentMoney(p.amount)} {source.currency}
            {source.status === 'verified' && (now
              ? ' → Versión ' + source.version + ' · ' + now.date + ' · ' + presentMoney(now.amount) + ' ' + source.currency
              : ' · Sin la misma referencia en la versión actual')}</li>;
        })}
      </ol>
    </div>}
    {reason ? <p className="text-amber-900">{reason}</p> :
      !opened && <p>Primero acredita la cuenta y confirma su apertura en B.</p>}
    {allowed && <p>Selecciona hasta {limit} líneas. Incorporarlas al borrador deja la distribución y la revisión pendientes.</p>}
    <TablaEjercicio title="Líneas del estado seleccionado" hideTitle rows={lines}
      columns={['Línea','Fecha','Referencia','Página','Importe (' + source.currency + ')','En el borrador']}
      row={(row,index) => <tr key={row.id}>
        <th scope="row"><span className="sm:hidden">Línea </span>{index+1}</th>
        <Celda label="Fecha">{row.date}</Celda><Celda label="Referencia">{row.reference || 'Sin referencia'}</Celda>
        <Celda label="Página">{row.page}</Celda>
        <Celda label={'Importe (' + source.currency + ')'}>{presentMoney(row.amount)}</Celda>
        <Celda label="En el borrador">{row.imported ? 'Incorporada' : previous.length ? 'Revisar versión' : !allowed ? 'Pendiente' :
          <input type="checkbox" className="ml-auto size-5!" aria-label={'Incorporar línea ' + (index+1) + ' · Página ' + row.page + ' · ' + row.date + ' · ' + row.reference + ' · ' + row.amount + ' ' + source.currency}
            checked={ids.includes(row.id)} disabled={ids.length >= limit && !ids.includes(row.id)}
            onChange={event => setIds(event.target.checked ? [...ids,row.id] : ids.filter(id => id !== row.id))} />}</Celda>
      </tr>} />
    {allowed && <button type="button" disabled={!chosen.length} onClick={review}>
      Revisar incorporación · {chosen.length === 1 ? '1 línea' : chosen.length + ' líneas'}
    </button>}
  </>;
}
