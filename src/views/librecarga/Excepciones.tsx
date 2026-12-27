import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import type { Company } from '../../shared/types';
import { areas, caseList, exceptionRows, filterCases, trackingStates,
  type CaseFilters, type CaseList, type Exception } from '../../lib/librecarga/excepciones';
import { pageSize } from '../../lib/librecarga/consultas';
import { reviewGroups, revisionKey } from '../../lib/librecarga/pendientes';
import { kindLabel } from '../../lib/librecarga/types';
import { input, message, money, Pager, statuses } from './comun';
import { Equivalencias } from './Configuracion';
import { Caso } from './PorCausa';
import { Bitacora, ownerName, Seguimiento } from './Seguimiento';
import { originLink } from './Soporte';

function Gestion({ company, row, directory, saved }: {
  company: Company; row: Exception; directory: CaseList; saved: (message: string) => void;
}) {
  const [tool, select] = useState<'mapping' | 'detail'>();
  const p = row.proposal, href = originLink(p.id);
  return (
    <div className='space-y-3 rounded-lg border p-3 mt-3'>
      <Seguimiento key={row.track.version} company={company.id} row={row} directory={directory} saved={saved} />
      <Bitacora company={company.id} event={p.id} members={directory.members} />
      <div className='flex items-center gap-2 flex-wrap border-t pt-3'>
        {row.mapping && <Button size='sm' variant='secondary' aria-expanded={tool === 'mapping'}
          onClick={() => select(tool === 'mapping' ? undefined : 'mapping')}>
          {tool === 'mapping' ? 'Cerrar equivalencia' : 'Corregir equivalencia'}
        </Button>}
        <Button size='sm' aria-expanded={tool === 'detail'}
          onClick={() => select(tool === 'detail' ? undefined : 'detail')}>Revisar caso</Button>
        {href && <a className='underline' href={href} target='_blank' rel='noopener noreferrer'>Abrir en LibreCarga</a>}
      </div>
      {tool === 'mapping' && row.mapping && <>
        <p>La equivalencia cambia para toda la empresa. Después de guardarla vuelve a comprobar la propuesta.</p>
        <Equivalencias company={company.id} initialKey={row.mapping}
          onSaved={() => { select(undefined); saved('Equivalencia actualizada. Se recalcularán las causas.'); }} />
      </>}
      {tool === 'detail' && <Caso company={company} item={p} close={() => select(undefined)} />}
    </div>
  );
}

const clear: CaseFilters = { area:'', owner:'', status:'', search:'' };
export function Excepciones({ company }: { company: Company }) {
  const [filters, setFilters] = useState(clear), [page, setPage] = useState(0);
  const [selected, select] = useState<string>(), [notice, saved] = useState('');
  const groups = useQuery({
    queryKey: ['lc',company.id,'causes'], queryFn: () => reviewGroups(company.id),
    staleTime:0, retry:false, refetchOnWindowFocus:false,
  });
  const list = useQuery({
    queryKey: ['lc',company.id,'exception-list'], queryFn: () => caseList(company.id),
    staleTime:0, retry:false, refetchOnWindowFocus:false,
  });
  const all = useMemo(() => list.data && groups.data ? exceptionRows(company.id,groups.data,list.data) : [],
    [company.id,groups.data,list.data]);
  const busy = list.isFetching || groups.isFetching;
  const refresh = () => { saved(''); void list.refetch(); void groups.refetch(); };
  const update = (next: Partial<CaseFilters>) => {
    setFilters({ ...filters, ...next }); setPage(0); select(undefined); saved('');
  };
  const directory = list.data;
  const rows = directory ? filterCases(all, filters, directory.userId) : [];
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  return (
    <SectionCard title='Centro de excepciones' actions={
      <Button size='sm' variant='secondary' disabled={busy} onClick={refresh}>Actualizar casos</Button>}>
      <div className='space-y-3 text-xs text-slate-700 wrap-anywhere'>
        <p className='text-slate-600'>Los responsables y las notas se guardan en LibrePaq. El caso sale de la lista al resolverse el movimiento.
          Marcarlo como listo no crea pólizas ni aprueba propuestas.</p>
        {notice && <p role='status' className='rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-900'>{notice}</p>}
        {list.isError || groups.isError ? <p role='alert' className='rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-800'>{message(list.error || groups.error)}</p>
          : busy || !groups.data || !directory ? <p role='status' className='text-slate-600'>Consultando casos vigentes…</p> : <>
            <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
              <label className='font-medium text-slate-700'>Área<select className={input + ' erp-select-standalone'} value={filters.area} onChange={e => update({area:e.target.value})}>
                <option value=''>Todas las áreas</option>
                {areas.map(area => <option key={area}>{area}</option>)}
              </select></label>
              <label className='font-medium text-slate-700'>Responsable<select className={input + ' erp-select-standalone'} value={filters.owner} onChange={e => update({owner:e.target.value})}>
                <option value=''>Todos</option>
                <option value='mine'>Mis pendientes</option>
                <option value='none'>Sin asignar</option>
                {directory.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select></label>
              <label className='font-medium text-slate-700'>Seguimiento<select className={input + ' erp-select-standalone'} value={filters.status} onChange={e => update({status:e.target.value})}>
                <option value=''>Todos</option>
                {Object.entries(trackingStates).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label className='font-medium text-slate-700'>Buscar referencia o expediente<input type='search' className={input} value={filters.search}
                onChange={e => update({search:e.target.value})} /></label>
            </div>
            <div className='flex items-center gap-3'>
              <p>{rows.length} de {all.length} casos</p>
              {Object.values(filters).some(Boolean) &&
                <Button size='sm' variant='ghost' onClick={() => update(clear)}>Limpiar filtros</Button>}
            </div>
            {!rows.length && <p>{all.length ? 'Ningún caso coincide con los filtros.' : 'Sin excepciones vigentes.'}</p>}
            <ul className='divide-y'>
              {rows.slice(current*pageSize,(current+1)*pageSize).map(row => {
                const p = row.proposal, key = revisionKey(p), open = selected === key;
                const reason = p.reason || p.issue;
                return <li key={key} className='space-y-1 py-3' data-exception={p.id}>
                  <div className='flex flex-wrap items-center gap-2'>
                    <h3 className='font-semibold grow'>{p.reference} · {row.area} · {row.title}</h3>
                    <Button size='sm' variant='secondary' aria-expanded={open}
                      onClick={() => { select(open ? undefined : key); saved(''); }}>
                      {open ? 'Cerrar caso' : 'Gestionar caso'}
                    </Button>
                  </div>
                  <p>{kindLabel[p.kind]} · {p.date} · {money(p.amount,p.currency)} · {statuses[p.status]} · versión {p.version}</p>
                  {reason && reason !== row.title && <p>{reason}</p>}
                  <p>{row.suggestion}</p>
                  <p className='font-medium'>{trackingStates[row.track.status]} · {ownerName(row.track.ownerId,directory.members)}</p>
                  {open && <Gestion company={company} row={row} directory={directory} saved={saved} />}
                </li>;
              })}
            </ul>
            {rows.length > pageSize && <Pager page={current} size={pageSize} total={rows.length}
              change={n => { setPage(n); select(undefined); }} />}
          </>}
      </div>
    </SectionCard>
  );
}
