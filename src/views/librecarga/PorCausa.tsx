import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import type { Company } from '../../shared/types';
import type { Cause } from '../../lib/librecarga/causas';
import { pageSize } from '../../lib/librecarga/consultas';
import { caseDetail, reviewGroups, revisionKey, type Pending } from '../../lib/librecarga/pendientes';
import { kindLabel } from '../../lib/librecarga/types';
import { input, message, money, Pager, statuses } from './comun';
import { Equivalencias } from './Configuracion';
import { Revision } from './Revision';

function Caso({ company, item, close }: { company: Company; item: Pending; close: () => void }) {
  const detail = useQuery({
    queryKey: ['lc', company.id, 'case', revisionKey(item)], queryFn: () => caseDetail(company.id, item),
    staleTime: 0, retry: false,
  });
  if (detail.isError) return <p role='alert'>{message(detail.error)}</p>;
  if (detail.isFetching || !detail.data) return <p role='status'>Consultando propuesta…</p>;
  return <Revision company={company} p={detail.data} connected close={close} />;
}

function summary(snapshot: Cause, groups: Cause[], exceptions: Set<string>) {
  const before = new Set(snapshot.rows.map(revisionKey).filter(k => !exceptions.has(k)));
  const still = new Set(groups.find(g => g.code === snapshot.code)?.rows.map(revisionKey));
  const changed = groups.filter(g => g.code !== snapshot.code).flatMap(g => g.rows)
    .filter(p => before.has(revisionKey(p))).length;
  const remaining = [...before].filter(k => still.has(k)).length;
  return { changed, remaining, retired: before.size - changed - remaining };
}

export function PorCausa({ company }: { company: Company }) {
  const [group, setGroup] = useState<Cause>(), [page, setPage] = useState(0);
  const [exceptions, setExceptions] = useState(new Set<string>()), [showExcluded, setExcluded] = useState(false);
  const [search, setSearch] = useState(''), [selected, setSelected] = useState<string>(), [edit, setEdit] = useState(false);
  const [savedKey, setSavedKey] = useState<string>();
  const q = useQuery({
    queryKey: ['lc', company.id, 'causes'], queryFn: () => reviewGroups(company.id),
    staleTime: 0, refetchOnWindowFocus: false,
  });
  const groups = q.data || [];
  const excluded = (p: Pending) => exceptions.has(revisionKey(p));
  const all = groups.flatMap(g => g.rows), saved = all.filter(excluded);
  const active = groups.find(g => g.code === group?.code);
  const cases = showExcluded ? saved : (active?.rows || []).filter(p => !excluded(p));
  const rows = cases.filter(p => [p.reference,p.source,p.reason,...(p.allocations || []).map(a => a.reference)]
    .join(' ').toUpperCase().includes(search.trim().toUpperCase()));
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const item = rows.find(p => revisionKey(p) === selected);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected && detail.current) {
      detail.current.focus({ preventScroll: true });
      detail.current.scrollIntoView({ block: 'start' });
    }
  }, [selected]);
  const counts = group && summary(group, groups, exceptions);
  const title = showExcluded ? 'Excepciones de esta revisión' : group?.title;
  function reset() {
    setPage(0); setSelected(undefined); setEdit(false); setSearch(''); setSavedKey(undefined);
  }
  function choose(next?: Cause, onlyExceptions = false, example?: Pending) {
    reset(); setGroup(next); setExcluded(onlyExceptions);
    if (example) setSelected(revisionKey(example));
  }
  function toggle(p: Pending) {
    const next = new Set(exceptions), key = revisionKey(p);
    if (next.has(key)) next.delete(key); else next.add(key);
    setExceptions(next);
    setSelected(undefined);
  }
  return (
    <SectionCard title='Revisión por causa' actions={<Button size='sm' variant='secondary' disabled={q.isFetching}
      onClick={() => { setSelected(undefined); setEdit(false); void q.refetch(); }}>Recalcular causas</Button>}>
      <div className='space-y-3 text-sm wrap-anywhere'>
        <p>Se muestra la primera causa detectada por propuesta. Recalcular o excluir no aprueba ni rechaza movimientos.</p>
        {savedKey && <div className='rounded-lg bg-emerald-50 p-3 text-emerald-900' role='status'>
          <strong>Equivalencia actualizada.</strong> {savedKey}
        </div>}
        {q.isError ? <p role='alert'>{message(q.error)}</p> : q.isFetching || !q.data
          ? <p role='status'>Cotejando todas las páginas de la empresa…</p> : <>
            <div className='flex flex-wrap gap-3 items-center'>
              {title && <Button size='sm' variant='ghost' onClick={() => choose()}>Volver a las causas</Button>}
              <span>{all.length} propuestas · {groups.length} causas</span>
              <Button size='sm' variant='secondary' disabled={!saved.length || showExcluded}
                onClick={() => choose(undefined, true)}>Excepciones ({saved.length})</Button>
              <span>Se conservan hasta salir de esta sección o cambiar de versión.</span>
            </div>
            {!title ? <ul className='divide-y'>
              {!all.length && <li>No hay propuestas pendientes, bloqueadas ni rechazadas.</li>}
              {groups.map(g => {
                const included = g.rows.filter(p => !excluded(p)), example = included[0];
                return <li key={g.code} className='flex flex-wrap gap-2 py-3 items-center' data-cause={g.code}>
                  <div className='grow'>
                    <h3 className='font-semibold'>{g.title}</h3>
                    {g.mapping && <p>{g.mapping}</p>}
                    <p>{included.length} por revisar · {g.rows.length - included.length} excepciones</p>
                  </div>
                  <Button size='sm' variant='secondary' disabled={!example}
                    onClick={() => choose(g, false, example)}>Revisar ejemplo</Button>
                  <Button size='sm' onClick={() => choose(g)}>Ver afectados</Button>
                </li>;
              })}
            </ul> : <>
              <h3 className='font-semibold text-base'>{title}</h3>
              {counts && <p role='status'>Del grupo inicial, sin excepciones, {counts.remaining} conservan esta causa,
                {' '}{counts.changed} pasaron a otra revisión y {counts.retired} cambiaron de versión o salieron de la bandeja.</p>}
              {group && !showExcluded && <div className='flex items-center flex-wrap gap-2'>
                <Button variant='secondary' size='sm' aria-expanded={edit}
                  onClick={() => { setEdit(!edit); setSelected(undefined); setSavedKey(undefined); }}>
                  {edit ? 'Cerrar equivalencias' : 'Corregir equivalencias'}
                </Button>
                {group.mapping && savedKey !== group.mapping && <span>{group.mapping}</span>}
              </div>}
              {edit && <>
                <p>La equivalencia se aplica a toda la empresa. Las excepciones sólo se apartan de esta revisión.</p>
                <Equivalencias company={company.id} initialKey={group?.mapping}
                  onSaved={key => { setSavedKey(key); setEdit(false); }} />
              </>}
              {item && !edit && <div className='scroll-mt-32' ref={detail} tabIndex={-1} role='region'
                aria-label={'Detalle de ' + item.reference}>
                <Caso key={revisionKey(item)} company={company} item={item} close={() => setSelected(undefined)} />
              </div>}
              <label className='block'>Buscar referencia o expediente
                <input className={input} value={search} onChange={e => {
                  setSearch(e.target.value); setPage(0); setSelected(undefined);
                }} />
              </label>
              <p>{rows.length} de {cases.length} casos</p>
              <ul className='divide-y'>
                {rows.slice(current * pageSize, (current + 1) * pageSize).map(p => <li key={p.id} data-event={p.id}
                  className='flex flex-wrap items-center gap-2 py-3'>
                  <div className='grow'>
                    <strong>{p.reference}</strong> · {p.date} · {money(p.amount,p.currency)}
                    <p>{kindLabel[p.kind]} · {statuses[p.status]} · versión {p.version}</p>
                    {(p.reason || p.issue) && <p>{p.reason || p.issue}</p>}
                  </div>
                  {!showExcluded && <Button size='sm' variant='secondary' aria-expanded={item?.id === p.id}
                    onClick={() => { setEdit(false); setSelected(revisionKey(p)); }}>Revisar caso</Button>}
                  <Button size='sm' variant='ghost' onClick={() => toggle(p)}>
                    {showExcluded ? 'Reincorporar' : 'Excluir de revisión'}
                  </Button>
                </li>)}
              </ul>
              <Pager page={current} total={rows.length} size={pageSize}
                change={n => { setPage(n); setSelected(undefined); }} />
            </>}
          </>}
      </div>
    </SectionCard>
  );
}
