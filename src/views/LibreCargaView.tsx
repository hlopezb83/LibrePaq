import { DossierConciliacion } from './librecarga/DossierConciliacion';
import { selectProposal } from './librecarga/seleccionPropuesta';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { Plug } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCompany, useOptionalCompany } from '../context/CompanyContext';
import { canManageLibreCarga } from '../lib/librecarga/acceso';
import { showBridge } from '../lib/librecarga/configuracion';
import { Button, getButtonClasses, LoadingState, PageHeader, StatusBadge } from '../components/ui';
import { companyLink, inbox, pageSize } from '../lib/librecarga/servicio';
import type { Proposal } from '../lib/librecarga/types';
import type { Company } from '../shared/types';
import { Conexion, Equivalencias } from './librecarga/Configuracion';
import { Revision, type ReviewDraft } from './librecarga/Revision';
import { message } from './librecarga/comun';
import { Rentabilidad } from './librecarga/Rentabilidad';
import { Bandeja } from './librecarga/Bandeja';
import { useBankCatalog, UltimoContacto } from './librecarga/BancosOrigen';
import { Historico } from './librecarga/Historico';
import { Reclasificacion } from './librecarga/Reclasificacion';
import { PorCausa } from './librecarga/PorCausa';
import { Excepciones } from './librecarga/Excepciones';
import { Bitacora } from './librecarga/Seguimiento';
import { Conciliacion } from './librecarga/Conciliacion';
import { useConsultaOrigen } from './librecarga/useConsultaOrigen';
import { ReconstruccionEjercicio } from './reconstruccion/ReconstruccionEjercicio';
import { c1, c3, c5 } from '../components/ui/cls';

const sections = [
  'Bandeja', 'Estados bancarios', 'Por causa', 'Excepciones', 'Conciliación', 'Expediente', 'Histórico', 'Reclasificación', 'Configuración', 'Rentabilidad',
] as const;

export function Workspace({ company, manage, expediente }: { company: Company; manage: boolean; expediente?: string }) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Proposal['status'] | 'all'>('all'),
    [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<ReviewDraft>();
  const detail = useRef<HTMLDivElement>(null);
  const configButton = useRef<HTMLButtonElement>(null);
  function focusReview() {
    const panel = detail.current;
    if (!panel) return;
    const bar = document.getElementById('workspace-sticky-header');
    if (bar) panel.style.scrollMarginTop = (bar.offsetHeight + 12) + 'px';
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function clearSelection() {
    setSelected(undefined);
    setDraft(undefined);
  }
  const link = useQuery({ queryKey: ['lc', company.id, 'link'], queryFn: () => companyLink(company.id) });
  const connected = link.isSuccess && !!link.data?.active;
  const contact = useBankCatalog(company.id, connected);
  const actor = useOptionalCompany()?.actorId;
  const bankActor = connected && contact.isSuccess && contact.data.pilot && actor;
  const connectionHint = link.isPending ? 'Verificando conexión con LibreCarga…'
    : link.isError ? 'No se pudo verificar la conexión con LibreCarga.'
    : connected ? undefined
    : link.data ? 'Conexión revocada.' : 'Sin conexión con LibreCarga.';
  const accessHint = contact.isPending ? 'Verificando acceso bancario…' : 'La recepción bancaria no está disponible para este usuario.';
  const { receipt, focusedView, bankPanel } = useConsultaOrigen(company, bankActor, connectionHint ?? accessHint,
    contact.data?.authorized ? () => setArea('Configuración') : undefined);
  const [area, setArea] = useState<(typeof sections)[number]>(receipt ? 'Estados bancarios' : expediente ? 'Expediente' : 'Bandeja');
  const q = useQuery({
    queryKey: ['lc', company.id, 'inbox', page, filter],
    queryFn: () => inbox(company.id, page, filter),
    enabled: !receipt?.bank,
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
  if (focusedView) return focusedView;
  const dossier = area === 'Expediente' && connected
    ? <DossierConciliacion company={company.id} initial={expediente} /> : null;
  return (
    <div className='space-y-4'>
      <PageHeader icon={<Plug className='w-5 h-5' aria-hidden='true' />} title='Integraciones · LibreCarga'
        titleBadge={connected ? <StatusBadge tone='emerald' dot>Conectada</StatusBadge> : undefined}
        subtitle={<span className='flex flex-wrap items-center gap-x-3 gap-y-0.5'>
          <span>{company.name} · <span className='font-mono'>{company.rfc}</span></span>
          {connected && link.data && <span>Movimientos desde el {link.data.cutoff} (inclusive)</span>}
        </span>}
        actions={connected && contact.data?.authorized && <Link to='/integraciones/asistentes-mcp'
          className={getButtonClasses('secondary', 'sm')}>Administrar asistentes MCP</Link>} />
      {area !== 'Estados bancarios' && <ReconstruccionEjercicio companyId={company.id} year={company.currentYear} period={company.currentPeriod} />}
      <nav aria-label='Secciones de LibreCarga' className='erp-tabbar-wrap min-w-0 rounded-2xl border border-slate-300/90 bg-white p-2 shadow-2xs'>
        <div className='erp-tab-scroller flex items-center gap-1.5 pb-0.5 md:flex-wrap'>
          {sections.filter(a => a === 'Estados bancarios' ? bankActor :
            connected || !['Reclasificación', 'Por causa', 'Excepciones', 'Conciliación', 'Expediente'].includes(a)).map((a) => (
            <Button key={a} ref={a === 'Configuración' ? configButton : undefined} size='sm'
              variant={a === area ? 'primary' : 'ghost'} aria-pressed={a === area}
              className={a === area ? 'whitespace-nowrap text-white!' : 'whitespace-nowrap bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-900'}
              onClick={() => setArea(a)}>{a}</Button>
          ))}
        </div>
      </nav>
      {area === 'Estados bancarios' && !bankActor && connected &&
        <p role='status' className={c1}>{accessHint}</p>}
      {area === 'Estados bancarios' && bankPanel}
      {link.isPending && <LoadingState title={connectionHint} />}
      {link.isError && (
        <div role='alert' className='flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800'>
          <p>{connectionHint} {message(link.error)}</p>
          <Button size='sm' disabled={link.isFetching} onClick={() => void link.refetch()}>Reintentar</Button>
        </div>
      )}
      {link.isSuccess && !connected && (!manage || area !== 'Configuración') && (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>
          <p role='status'>
            <strong>{connectionHint}</strong>{' '}
            {manage ? 'Vincula la empresa para recibir y revisar propuestas.'
              : 'Pide al propietario o a un socio que vincule la empresa para reanudar la revisión.'}
          </p>
          {manage && (
            <Button size='sm' onClick={() => { setArea('Configuración'); configButton.current?.focus(); }}>
              Ir a Configuración
            </Button>
          )}
        </div>
      )}
      {area === 'Configuración' && (
        <>
          {manage && link.isSuccess && <Conexion company={company.id} link={link.data} />}
          <Equivalencias company={company.id} />
        </>
      )}
      {area === 'Rentabilidad' && <Rentabilidad company={company.id} />}
      {area === 'Por causa' && connected && <PorCausa company={company} />}
      {area === 'Excepciones' && connected && <Excepciones key={company.id} company={company} />}
      {area === 'Conciliación' && connected && link.data && link.data.company_id === company.id && (
        <Conciliacion key={[company.id,company.currentYear,company.currentPeriod,link.data.cutoff].join(':')}
          company={company} cutoff={link.data.cutoff} navigate={next => {
            if (next === 'Bandeja') { setFilter('all'); setPage(0); clearSelection(); }
            setArea(next);
          }} />
      )}
      {dossier}
      {area === 'Histórico' && <Historico key={company.currentYear} company={company.id} year={company.currentYear} />}
      {area === 'Reclasificación' && connected && (
        <Reclasificacion key={company.currentYear} company={company.id} year={company.currentYear} />
      )}
      {area === 'Bandeja' && (
        <>
          {connected && contact.data && <UltimoContacto status={contact.data} />}
          {connected && contact.isError && <p role="alert" className={c5}>No se pudo consultar la última comunicación. Actualiza la bandeja.</p>}
          <Bandeja
            q={q} connected={connected} relocating={relocating} page={page} filter={filter} selected={p?.id}
            refresh={() => { void q.refetch(); void link.refetch(); if (connected) void contact.refetch(); }}
            onFilter={(next) => { setFilter(next); setPage(0); clearSelection(); }}
            onSelect={(id) => selectProposal(selected, id, focusReview, setDraft, setSelected)}
            onPage={(n) => { clearSelection(); setPage(n); }}
          />
          {p && (
            <div ref={detail} tabIndex={-1} role='region' aria-label={'Detalle de ' + p.data.reference}
              className='scroll-mt-24 rounded-md focus-visible:outline focus-visible:outline-2'>
              <Revision
                key={p.id + ':' + p.updated_at}
                company={company}
                p={p}
                draft={draft}
                onDraft={setDraft}
                connected={connected}
                connectionHint={connectionHint}
                close={() => {
                  document.getElementById('lc-review-' + p.id)?.focus();
                  clearSelection();
                }}
              />
              {connected && p.company_id === company.id && <Bitacora key={p.id} company={company.id} event={p.id} />}
            </div>
          )}
        </>
      )}
    </div >
  );
}
export function LibreCargaView() {
  const { hasAdminAccess, loading } = useAuth();
  const { empresaBanco: origin, mesBanco, cuentaOrigen, acuse, versionAcuse, expediente } = useSearch({ from: '/integraciones/librecarga' });
  const { activeCompany, effectiveCompanyRole, isRoleResolving, isLoading, isReadOnlySupportMode, isReadOnlyClient } =
    useCompany();
  if (loading || isLoading || isRoleResolving) return <LoadingState title='Verificando empresa y permisos…' />;
  if (hasAdminAccess || !activeCompany || !showBridge(activeCompany, effectiveCompanyRole, isReadOnlySupportMode || isReadOnlyClient)) {
    return <p role='status' className='rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700'>Esta integración no está disponible para la empresa seleccionada.</p>;
  }
  const incomplete = !!versionAcuse && (!origin || !mesBanco || !cuentaOrigen || !acuse);
  if (incomplete || ((origin || mesBanco || cuentaOrigen || acuse) && (origin !== activeCompany.id || !mesBanco))) return <p role="alert" className={c3}>
    {incomplete ? 'Enlace bancario incompleto.' : 'La empresa activa no corresponde al enlace bancario. Selecciona la empresa de origen y vuelve a abrir el enlace.'}
    {' '}<Link to="/integraciones/librecarga" search={{}} className={getButtonClasses('secondary', 'sm', 'ml-2')}>Salir de la consulta</Link>
  </p>;
  return <Workspace key={JSON.stringify([activeCompany.id, cuentaOrigen, versionAcuse, versionAcuse && mesBanco, versionAcuse && acuse, expediente])} company={activeCompany} expediente={expediente} manage={canManageLibreCarga(effectiveCompanyRole)} />;
}
