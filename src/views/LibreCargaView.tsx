import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouter, useSearch } from '@tanstack/react-router';
import { useAuth } from '../context/AuthContext';
import { useCompany, useOptionalCompany } from '../context/CompanyContext';
import { canManageLibreCarga } from '../lib/librecarga/acceso';
import { showBridge } from '../lib/librecarga/configuracion';
import { Button } from '../components/ui';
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
import { RecepcionBancaria } from './librecarga/RecepcionBancaria';
import { ReconstruccionEjercicio } from './reconstruccion/ReconstruccionEjercicio';

const sections = [
  'Bandeja', 'Estados bancarios', 'Por causa', 'Excepciones', 'Conciliación', 'Histórico', 'Reclasificación', 'Configuración', 'Rentabilidad',
] as const;

// Volver a abrir la fila en revisión conserva su borrador. Otra fila inicia una revisión limpia.
export function selectProposal(current: string | undefined, next: string, focus: () => void,
  setDraft: (value: ReviewDraft | undefined) => void, setSelected: (value: string) => void) {
  if (current === next) {
    focus();
    return;
  }
  setDraft(undefined);
  setSelected(next);
}

export function Workspace({ company, manage }: { company: Company; manage: boolean }) {
  const router = useRouter({ warn: false });
  const [receipt] = useState(() => {
    const params = router?.state.location.search;
    return params?.empresaBanco === company.id && params.mesBanco && Number(params.mesBanco.slice(0, 4)) < 9999
      ? { month: params.mesBanco, id: params.acuse, bank: params.cuentaOrigen } : undefined;
  });
  const [bankMonth, setBankMonth] = useState(receipt?.month);
  const [area, setArea] = useState<(typeof sections)[number]>(receipt ? 'Estados bancarios' : 'Bandeja'),
    [page, setPage] = useState(0);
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
  const bankPanel = bankActor && <RecepcionBancaria
        initialMonth={bankMonth} focusReceipt={receipt?.month === bankMonth ? receipt?.id : undefined}
        originBank={receipt?.bank} readOnly={!!receipt?.bank}
        remember={(mesBanco, acuse) => {
          setBankMonth(mesBanco);
          if (router) void router.navigate({ to: '/integraciones/librecarga', replace: true, resetScroll: false,
            search: { empresaBanco: company.id, mesBanco, acuse, cuentaOrigen: receipt?.bank } });
        }}
        scope={{ company: company.id, actor: bankActor, year: company.currentYear, month: company.currentPeriod }}
        configure={!receipt?.bank && contact.data?.authorized ? () => setArea('Configuración') : undefined} />;
  if (receipt?.bank) return <main className="mx-auto max-w-5xl space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="font-semibold">{company.name} · {company.rfc}</h1>
      <Link to="/integraciones/librecarga" search={{ empresaBanco: company.id, mesBanco: bankMonth }}
        className="py-2 text-sm font-medium text-blue-800 underline">Ver todas las cuentas</Link>
    </div>
    {bankPanel || <p role="status">{connectionHint ?? (contact.isPending ? 'Verificando acceso bancario…'
      : 'La recepción bancaria no está disponible para este usuario.')}</p>}
  </main>;
  return (
    <main className='p-4 sm:p-6 space-y-4 max-w-7xl mx-auto'>
      <header>
        <h1 className='text-2xl font-semibold'>Integraciones · LibreCarga</h1>
        <div className='mt-1 flex flex-wrap items-center gap-x-3 gap-y-1'>
          <p>{company.name} · {company.rfc}</p>
          {connected && link.data && <p>Movimientos desde el {link.data.cutoff} (inclusive)</p>}
          {connected && contact.data?.authorized && <Link to="/integraciones/asistentes-mcp"
            className="text-sm font-medium text-blue-800 underline">Administrar asistentes MCP</Link>}
          {connected && (
            <span className='rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800'>Conectada</span>
          )}
        </div>
      </header>
      {area !== 'Estados bancarios' && <ReconstruccionEjercicio companyId={company.id} year={company.currentYear} period={company.currentPeriod} />}
      <nav aria-label='Secciones de LibreCarga' className='flex flex-wrap gap-2'>
        {sections.filter(a => a === 'Estados bancarios' ? bankActor :
          connected || !['Reclasificación', 'Por causa', 'Excepciones', 'Conciliación'].includes(a)).map((a) => (
          <Button key={a} ref={a === 'Configuración' ? configButton : undefined}
            variant={a === area ? 'primary' : 'secondary'} aria-pressed={a === area}
            onClick={() => setArea(a)}>{a}</Button>
        ))}
      </nav>
      {area === 'Estados bancarios' && !bankActor && connected &&
        <p role="status">{contact.isPending ? 'Verificando acceso bancario…' : 'La recepción bancaria no está disponible para este usuario.'}</p>}
      {area === 'Estados bancarios' && bankPanel}
      {link.isPending && <p role='status'>{connectionHint}</p>}
      {link.isError && (
        <div role='alert' className='flex flex-wrap items-center gap-2 text-red-800'>
          <p>{connectionHint} {message(link.error)}</p>
          <Button size='sm' disabled={link.isFetching} onClick={() => void link.refetch()}>Reintentar</Button>
        </div>
      )}
      {link.isSuccess && !connected && (!manage || area !== 'Configuración') && (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950'>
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
      {area === 'Histórico' && <Historico key={company.currentYear} company={company.id} year={company.currentYear} />}
      {area === 'Reclasificación' && connected && (
        <Reclasificacion key={company.currentYear} company={company.id} year={company.currentYear} />
      )}
      {area === 'Bandeja' && (
        <>
          {connected && contact.data && <UltimoContacto status={contact.data} />}
          {connected && contact.isError && <p role="alert">No se pudo consultar la última comunicación. Actualiza la bandeja.</p>}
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
    </main>
  );
}
export function LibreCargaView() {
  const { hasAdminAccess, loading } = useAuth();
  const { empresaBanco: origin, mesBanco, cuentaOrigen, acuse } = useSearch({ from: '/integraciones/librecarga' });
  const { activeCompany, effectiveCompanyRole, isRoleResolving, isLoading, isReadOnlySupportMode, isReadOnlyClient } =
    useCompany();
  if (loading || isLoading || isRoleResolving) return <p className='p-5'>Verificando empresa y permisos…</p>;
  if (hasAdminAccess || !activeCompany || !showBridge(activeCompany, effectiveCompanyRole, isReadOnlySupportMode || isReadOnlyClient)) {
    return <p role='status' className='p-5'>Esta integración no está disponible para la empresa seleccionada.</p>;
  }
  if ((origin || mesBanco || cuentaOrigen || acuse) && (origin !== activeCompany.id || !mesBanco)) return <p role="alert" className="p-5">
    La empresa activa no corresponde al enlace bancario. Selecciona la empresa de origen y vuelve a abrir el enlace.
    {' '}<Link to="/integraciones/librecarga" search={{}} className="underline">Salir de la consulta</Link>
  </p>;
  return <Workspace key={JSON.stringify([activeCompany.id, cuentaOrigen])} company={activeCompany} manage={canManageLibreCarga(effectiveCompanyRole)} />;
}
