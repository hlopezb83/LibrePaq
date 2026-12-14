import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { canManageLibreCarga } from '../lib/librecarga/acceso';
import { showBridge } from '../lib/librecarga/configuracion';
import { Button, SectionCard } from '../components/ui';
import { companyLink, inbox, pageSize, profit } from '../lib/librecarga/servicio';
import { kindLabel, type Proposal } from '../lib/librecarga/types';
import type { Company } from '../shared/types';
import { Conexion, Equivalencias } from './librecarga/Configuracion';
import { Revision, type ReviewDraft } from './librecarga/Revision';
import { input, message, money, Pager, statuses } from './librecarga/comun';

function Rentabilidad({ company }: { company: string }) {
  const [page, setPage] = useState(0);
  const q = useQuery({ queryKey: ['lc', company, 'profit', page], queryFn: () => profit(company, page) });
  return (
    <SectionCard title='Rentabilidad por embarque'>
      {q.error
        ? <p role='alert'>{message(q.error)}</p>
        : q.isPending
        ? <p>Cargando rentabilidad…</p>
        : !q.data.rows.length
        ? <p>Sin partidas aprobadas distribuidas a embarques.</p>
        : (
          <div className='space-y-3'>
            <ul className='space-y-3 sm:hidden' aria-label='Rentabilidad por embarque y segmento'>
              {q.data.rows.map((r, i) => (
                <li key={i} className='rounded-lg border p-3 text-sm'>
                  <p className='break-words font-semibold'>{r.reference}</p>
                  <p className='break-words'>{r.mode} · {r.ejercicio}-{r.periodo}</p>
                  <p className='mt-1 break-words'>Segmento · {r.segment}</p>
                  <dl className='mt-2 space-y-1 border-t pt-2 tabular-nums'>
                    {[
                      ['Ingresos', money(r.revenue)],
                      ['Costos', money(r.costs)],
                      ['Utilidad', money(r.profit)],
                    ].map(([label, value]) => (
                      <div key={label} className='flex flex-wrap justify-between gap-x-2 last:font-semibold'>
                        <dt>{label}</dt>
                        <dd className='ml-auto break-all text-right'>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <div className='hidden overflow-x-auto sm:block' role='region' aria-label='Rentabilidad por embarque y segmento' tabIndex={0}>
              <table className='w-full whitespace-nowrap text-sm text-left tabular-nums [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2'>
                <thead>
                  <tr>
                    <th className='sticky left-0 z-10 bg-slate-50 dark:bg-slate-900'>Embarque</th>
                    <th>Segmento</th>
                    <th>Modo</th>
                    <th>Período</th>
                    <th className='text-right'>Ingresos</th>
                    <th className='text-right'>Costos</th>
                    <th className='text-right'>Utilidad MXN</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.rows.map((r, i) => (
                    <tr key={i}>
                      <td className='sticky left-0 bg-white dark:bg-slate-900 font-medium'>{r.reference}</td>
                      <td>{r.segment}</td>
                      <td>{r.mode}</td>
                      <td>{r.ejercicio}-{r.periodo}</td>
                      <td className='text-right'>{money(r.revenue)}</td>
                      <td className='text-right'>{money(r.costs)}</td>
                      <td className='text-right'>{money(r.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} size={pageSize} total={q.data.count} change={setPage} />
          </div>
        )}
    </SectionCard>
  );
}
function Workspace({ company, manage }: { company: Company; manage: boolean }) {
  const [area, setArea] = useState<'Bandeja' | 'Configuración' | 'Rentabilidad'>('Bandeja'),
    [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Proposal['status'] | 'all'>('all'),
    [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<ReviewDraft>();
  const detail = useRef<HTMLDivElement>(null);
  function focusReview() {
    detail.current?.focus({ preventScroll: true });
    detail.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function clearSelection() {
    setSelected(undefined);
    setDraft(undefined);
  }
  const link = useQuery({ queryKey: ['lc', company.id, 'link'], queryFn: () => companyLink(company.id) });
  const q = useQuery({
    queryKey: ['lc', company.id, 'inbox', page, filter],
    queryFn: () => inbox(company.id, page, filter),
    staleTime: 0,
  });
  const p = q.data?.rows.find((r) => r.id === selected);
  const last = q.data ? Math.max(0, Math.ceil(q.data.count / pageSize) - 1) : page;
  const relocating = page > last;
  useEffect(() => {
    if (!relocating) return;
    clearSelection();
    setPage(last);
  }, [relocating, last]);
  useEffect(() => {
    if (area === 'Bandeja' && p?.id) focusReview();
  }, [area, p?.id]);
  return (
    <main className='p-4 sm:p-6 space-y-4 max-w-7xl mx-auto'>
      <header>
        <h1 className='text-2xl font-semibold'>Integraciones · LibreCarga</h1>
        <p>{company.name} · {company.rfc}</p>
      </header>
      <nav aria-label='Secciones de LibreCarga' className='flex flex-wrap gap-2'>
        {(['Bandeja', 'Configuración', 'Rentabilidad'] as const).map((a) => (
          <Button
            key={a}
            variant={a === area ? 'primary' : 'secondary'}
            aria-pressed={a === area}
            onClick={() => setArea(a)}
          >
            {a}
          </Button>
        ))}
      </nav>
      {link.error && <p role='alert'>{message(link.error)}</p>}
      {area === 'Configuración' && (
        <>
          {manage && link.isSuccess && <Conexion company={company.id} link={link.data} />}
          <Equivalencias company={company.id} />
        </>
      )}
      {area === 'Rentabilidad' && <Rentabilidad company={company.id} />}
      {area === 'Bandeja' && (
        <>
          <SectionCard
            title='Propuestas contables'
            actions={
              <Button
                size='sm'
                variant='secondary'
                onClick={() => {
                  void q.refetch();
                  void link.refetch();
                }}
              >
                Actualizar
              </Button>
            }
          >
            <div className='space-y-3'>
              <label className='block'>
                Estado<select
                  className={input}
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value as typeof filter);
                    setPage(0);
                    clearSelection();
                  }}
                >
                  <option value='all'>Todos los estados</option>
                  {Object.entries(statuses).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
                </select>
              </label>
              {q.isError
                ? <p role='alert'>{message(q.error)}</p>
                : q.isPending || relocating
                ? <p>Cargando propuestas…</p>
                : q.data.rows.length
                ? (
                  <>
                    <div className='overflow-x-auto'>
                      <table className='block w-full text-left text-sm sm:table'>
                        <thead className='sr-only sm:not-sr-only'>
                          <tr>
                            <th>Fecha</th>
                            <th>Origen</th>
                            <th>Referencia</th>
                            <th>Importe</th>
                            <th>Estado</th>
                            <th>
                              <span className='sr-only'>Revisión</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className='block sm:table-row-group'>
                          {q.data.rows.map((r) => (
                            <tr key={r.id} className='grid grid-cols-2 items-center gap-2 border-t py-3 sm:table-row'>
                              <td className='text-xs sm:text-sm'>
                                {r.data.state === 'cancelled'
                                  ? 'Baja · ' + (r.data.cancelledOn || 'Fecha por confirmar')
                                  : (r.kind === 'rep' && r.data.state === 'active' ? 'Alta · ' : '') + r.data.date}
                              </td>
                              <td className='text-right sm:text-left'>{kindLabel[r.kind]}</td>
                              <td className='break-all font-medium sm:font-normal'>{r.data.reference}</td>
                              <td className='text-right tabular-nums'>{money(r.data.amount, r.data.currency)}</td>
                              <td className='font-medium sm:px-2'>{statuses[r.status]}</td>
                              <td className='text-right'>
                                <Button
                                  size='sm'
                                  variant='ghost'
                                  aria-label={'Revisar ' + r.data.reference + ' · ' + statuses[r.status] +
                                    (r.data.state === 'cancelled' ? ' · Baja' : '') + ' · versión ' + r.version}
                                  aria-expanded={p?.id === r.id}
                                  id={'lc-review-' + r.id}
                                  onClick={() => {
                                    if (selected === r.id) focusReview();
                                    else { setDraft(undefined); setSelected(r.id); }
                                  }}
                                >
                                  Detalle
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Pager
                      page={page}
                      total={q.data.count}
                      size={pageSize}
                      change={(n) => {
                        clearSelection();
                        setPage(n);
                      }}
                    />
                  </>
                )
                : <p>No hay propuestas para este estado.</p>}
            </div>
          </SectionCard>
          {p && (
            <div ref={detail} tabIndex={-1} role='region' aria-label={'Detalle de ' + p.data.reference}
              className='scroll-mt-24 rounded-md focus-visible:outline focus-visible:outline-2'>
              <Revision
                key={p.id + ':' + p.updated_at}
                company={company}
                p={p}
                draft={draft}
                onDraft={setDraft}
                connected={!!link.data?.active}
                close={() => {
                  document.getElementById('lc-review-' + p.id)?.focus();
                  clearSelection();
                }}
              />
            </div>
          )}
        </>
      )}
    </main>
  );
}
export function LibreCargaView() {
  const { hasAdminAccess, loading } = useAuth();
  const { activeCompany, effectiveCompanyRole, isRoleResolving, isLoading, isReadOnlySupportMode, isReadOnlyClient } =
    useCompany();
  if (loading || isLoading || isRoleResolving) return <p className='p-5'>Verificando empresa y permisos…</p>;
  if (hasAdminAccess || !activeCompany || !showBridge(activeCompany, effectiveCompanyRole, isReadOnlySupportMode || isReadOnlyClient)) {
    return <p role='status' className='p-5'>Esta integración no está disponible para la empresa seleccionada.</p>;
  }
  return <Workspace key={activeCompany.id} company={activeCompany} manage={canManageLibreCarga(effectiveCompanyRole)} />;
}
