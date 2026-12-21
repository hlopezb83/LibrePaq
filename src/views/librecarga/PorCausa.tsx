import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import type { Company } from '../../shared/types';
import type { Cause } from '../../lib/librecarga/causas';
import { pageSize } from '../../lib/librecarga/consultas';
import { batchLimit, eligibleForBatch } from '../../lib/librecarga/lotes';
import { caseDetail, reviewGroups, revisionKey, type Pending } from '../../lib/librecarga/pendientes';
import { kindLabel } from '../../lib/librecarga/types';
import { input, message, money, Pager, statuses } from './comun';
import { Equivalencias } from './Configuracion';
import { Revision } from './Revision';
import { ConfirmarLote } from './ConfirmarLote';

const batchKey = (p: Pending) => [p.company_id, p.kind, p.currency, p.date.slice(0, 7)].join(':');
function compatible(code: string, rows: Pending[]) {
  const seen = new Set<string>(), repeated = new Set<string>();
  if (code.startsWith('manual:')) for (const p of rows) {
    if (!eligibleForBatch(p)) continue;
    const key = batchKey(p);
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}
function heading(group: Cause, available: boolean) {
  return available ? 'Revisión individual o por lote · ' + kindLabel[group.rows[0]!.kind] : group.title;
}

export function Caso({ company, item, close }: { company: Company; item: Pending; close: () => void }) {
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
  const [batch, setBatch] = useState<{ keys: Set<string>; stamp: number }>();
  const [posted, setPosted] = useState<number>();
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
  const options = compatible(active?.code ?? '', cases);
  const available = !showExcluded && options.size > 0;
  const keys = available && batch?.stamp === q.dataUpdatedAt ? batch.keys : undefined;
  const picked = keys ? cases.filter(p => keys.has(revisionKey(p))) : [];
  const hidden = keys && search.trim() ? picked.length - rows.filter(p => keys.has(revisionKey(p))).length : 0;
  const first = picked[0];
  const canPick = (p: Pending) => p.company_id === company.id && eligibleForBatch(p) &&
    (first ? batchKey(first) === batchKey(p) : options.has(batchKey(p)));
  function pick(p: Pending) {
    if (!keys || !canPick(p)) return;
    const next = new Set(keys), key = revisionKey(p);
    if (!next.delete(key) && next.size < batchLimit) next.add(key);
    setBatch({ keys: next, stamp: q.dataUpdatedAt });
  }
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected && detail.current) {
      detail.current.focus({ preventScroll: true });
      detail.current.scrollIntoView({ block: 'start' });
    }
  }, [selected]);
  const counts = group && summary(group, groups, exceptions);
  const title = showExcluded ? 'Excepciones de esta revisión' : group && heading(group, available);
  function reset() {
    setPage(0); setSelected(undefined); setEdit(false); setSearch(''); setSavedKey(undefined);
    setBatch(undefined); setPosted(undefined);
  }
  function recalculate() {
    setSelected(undefined); setEdit(false); setBatch(undefined); void q.refetch();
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
      onClick={recalculate}>Recalcular causas</Button>}>
      <div className='space-y-3 text-sm wrap-anywhere'>
        <p>Se muestra la primera causa detectada por propuesta. Excluir solo aparta el caso de esta revisión.
          El seguimiento y los responsables se gestionan en la pestaña Excepciones.</p>
        {posted && <p role='status' className='rounded-lg bg-emerald-50 p-3 text-emerald-900'>
          Lote aprobado. Se registraron {posted} pólizas en {company.name}.
        </p>}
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
                    <h3 className='font-semibold'>{heading(g, compatible(g.code, included).size > 0)}</h3>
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
              {group && !showExcluded && !keys && <div className='flex items-center flex-wrap gap-2'>
                <Button variant='secondary' size='sm' aria-expanded={edit}
                  onClick={() => { setEdit(!edit); setSelected(undefined); setSavedKey(undefined); }}>
                  {edit ? 'Cerrar equivalencias' : 'Corregir equivalencias'}
                </Button>
                {available && !edit && <Button size='sm' onClick={() => {
                  setSelected(undefined); setPosted(undefined);
                  setBatch({ keys: new Set(), stamp: q.dataUpdatedAt });
                }}>Seleccionar lote</Button>}
                {group.mapping && savedKey !== group.mapping && <span>{group.mapping}</span>}
              </div>}
              {keys && <div className='space-y-2 rounded-lg border p-3'>
                <p>Marca de 2 a {batchLimit} propuestas nuevas del mismo tipo, mes y moneda.
                  Se comprobarán las cuentas en la vista previa.</p>
                {active?.code === 'manual:purchase' && <p>Solo compras nacionales simples PPD en pesos, del mismo proveedor y con la misma regla.</p>}
                <p role='status'>{picked.length} seleccionadas en todas las páginas
                  {first && ' · ' + first.date.slice(0, 7) + ' · ' + first.currency}
                  {hidden > 0 && ' · ' + hidden + ' fuera del filtro'}</p>
                <div className='flex flex-wrap items-center gap-2'>
                  <Button size='sm' variant='secondary' onClick={() => setBatch(undefined)}>Cancelar selección</Button>
                  <ConfirmarLote key={JSON.stringify([company.id, ...picked.map(revisionKey)])} company={company}
                    rows={picked} recalculate={recalculate} approved={n => { reset(); setPosted(n); }} />
                </div>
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
                  {keys && <label className='inline-flex items-center gap-2'>
                    <input type='checkbox' checked={keys.has(revisionKey(p))}
                      disabled={!canPick(p) || (!keys.has(revisionKey(p)) && picked.length >= batchLimit)}
                      aria-label={'Incluir ' + p.reference} onChange={() => pick(p)} />
                    {canPick(p) ? 'Incluir' : eligibleForBatch(p) && options.has(batchKey(p)) ? 'Otro lote' : 'Individual'}
                  </label>}
                  <div className='grow'>
                    <strong>{p.reference}</strong> · {p.date} · {money(p.amount,p.currency)}
                    <p>{kindLabel[p.kind]} · {statuses[p.status]} · versión {p.version}</p>
                    {(p.reason || p.issue) && <p>{p.reason || p.issue}</p>}
                  </div>
                  {!keys && !showExcluded && <Button size='sm' variant='secondary' aria-expanded={item?.id === p.id}
                    onClick={() => { setEdit(false); setSelected(revisionKey(p)); }}>Revisar caso</Button>}
                  {!keys && <Button size='sm' variant='ghost' onClick={() => toggle(p)}>
                    {showExcluded ? 'Reincorporar' : 'Excluir de revisión'}
                  </Button>}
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
