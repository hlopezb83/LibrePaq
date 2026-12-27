import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { actions, caseHistory, caseList, trackingStates, updateCase,
  type CaseAction, type CaseList, type Exception } from '../../lib/librecarga/excepciones';
import { input, message } from './comun';
import { c217, c82 } from '../../components/ui/cls';

export function ownerName(id: string | null, members: CaseList['members']) {
  return id ? members.find(m => m.id === id)?.name || 'Usuario anterior' : 'Sin asignar';
}
const labels: Record<CaseAction, string> = {
  take: 'Tomó el caso', assign: 'Asignó el caso', unassign: 'Quitó al responsable',
  start: 'Inició el trabajo', ready: 'Marcó listo para comprobar', reopen: 'Reabrió el caso',
};

type HistoryProps = { company: string; event: string; members?: CaseList['members'] };
function Historial({ company, event, members }: HistoryProps) {
  const history = useQuery({
    queryKey: ['lc',company,'exception-history',event], queryFn: () => caseHistory(company,event),
    retry:false, staleTime:0,
  });
  const directory = useQuery({
    queryKey: ['lc',company,'exception-list'], queryFn: () => caseList(company),
    enabled: !members, retry:false, staleTime:0,
  });
  const users = members || directory.data?.members || [];
  return (
    <section className='rounded-lg border p-3' aria-label='Bitácora de seguimiento'>
        <h4 className='font-semibold'>Bitácora de seguimiento</h4>
        {history.isError || (!members && directory.isError) ? <p role='alert'>{message(history.error || directory.error)}</p>
          : !history.data || history.isFetching || (!members && !directory.data) ? <p role='status'>Consultando bitácora…</p>
          : !history.data.length ? <p>Aún no hay acciones registradas para este origen.</p>
          : <ol className='divide-y'>
            {history.data.map(entry => <li key={entry.eventVersion + ':' + entry.version} className='py-2'>
              <p>Versión {entry.eventVersion} · {new Date(entry.date).toLocaleString('es-MX')} ·
                {' '}{entry.actor ? ownerName(entry.actor,users) : 'Usuario anterior'}</p>
              <p>{labels[entry.action]} · {trackingStates[entry.status]} · {ownerName(entry.ownerId,users)}</p>
              {entry.note && <p className='whitespace-pre-wrap'>{entry.note}</p>}
            </li>)}
          </ol>}
    </section>
  );
}

export function Bitacora(props: HistoryProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className='space-y-2 text-xs text-slate-700 wrap-anywhere'>
      <Button variant='secondary' size='sm' aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Ocultar bitácora' : 'Ver bitácora'}
      </Button>
      {open && <Historial {...props} />}
    </div>
  );
}

export function Seguimiento({ company, row, directory, saved }: {
  company: string; row: Exception; directory: CaseList; saved: (message: string) => void;
}) {
  const [owner, setOwner] = useState(''), [note, setNote] = useState('');
  const { ownerId, status } = row.track;
  const own = ownerId === directory.userId;
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (action: CaseAction) => updateCase(company,row,action,owner,note),
    retry: false,
    onSuccess: async updated => {
      setNote(''); setOwner('');
      saved(row.proposal.reference + ' · ' + trackingStates[updated.status] + ' · ' +
        ownerName(updated.ownerId, directory.members));
      await Promise.all(['exception-list','exception-history'].map(key =>
        client.invalidateQueries({ queryKey:['lc',company,key] })));
    },
  });
  const action = (name: CaseAction, disabled = false) => (
    <Button variant={name === 'unassign' ? 'ghost' : 'secondary'} size='sm' disabled={disabled || change.isPending}
      onClick={() => change.mutate(name)}>{actions[name]}</Button>
  );
  return (
    <fieldset className='min-w-0 space-y-3' disabled={change.isPending}>
      <legend className='font-semibold'>Seguimiento en LibrePaq</legend>
      <label className='block'>Nota de seguimiento
        <textarea className={input} rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)}
          placeholder='Opcional. Se guarda al cambiar el responsable o el estado.' />
      </label>
      <div className={c217}>
        <label className={c82}>Asignar a
          <select className={input + ' erp-select-standalone'} value={owner} onChange={e => setOwner(e.target.value)}>
            <option value=''>Elige un responsable</option>
            {directory.members.filter(m => m.id !== ownerId).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        {action('assign',!owner || !directory.members.some(m => m.id === owner))}
        {ownerId ? action('unassign') : action('take')}
        {own && status === 'open' && action('start')}
        {own && status === 'working' && action('ready')}
        {status === 'ready' && action('reopen')}
      </div>
      {status === 'ready' && <p>Comprueba el movimiento vigente. Este estado conserva el caso en seguimiento.</p>}
      {change.isError && <p role='alert' className='text-red-800'>{message(change.error)}</p>}
    </fieldset>
  );
}
