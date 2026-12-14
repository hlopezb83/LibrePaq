import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Activity, Bell, CheckCircle2, Clock3, PauseCircle, Plug } from 'lucide-react';
import { AdminPaginationBar, AdminSearchInput, AlertBanner, Button, KpiCard, SectionCard, Select } from '../../components/ui';
import { controlAllowed, cloudSupportSession, getIntegrationPanel, states, type AdminLink } from '../../lib/librecarga/admin';
import { formatAdminDateTime } from './adminFormatters';
import { IntegrationDetail, LinkState } from './IntegrationDetail';

export function AdminIntegrations({ actor, initialCompany }: { actor: string; initialCompany?: string }) {
  const session = useQuery({
    queryKey: ['admin-integrations', actor, 'support'],
    queryFn: () => cloudSupportSession('status'),
    retry: false, gcTime: 0, refetchInterval: 30_000
  });
  const exit = useMutation({
    mutationFn: (id: string) => cloudSupportSession('end', id),
    onSuccess: () => session.refetch()
  });
  if (session.isPending) return <p role="status">Verificando sesión…</p>;
  if (session.error) return (
    <AlertBanner tone="danger" action={<Button size="sm" onClick={() => void session.refetch()}>Reintentar</Button>}>
      No se pudo comprobar el acceso al panel.
    </AlertBanner>
  );
  if (session.data) return (
    <AlertBanner tone="warning" action={
      <Button size="sm" loading={exit.isPending} onClick={() => exit.mutate(session.data!)}>Terminar Modo Soporte</Button>
    }>
      Hay una sesión de soporte en este navegador. Termínala para consultar las integraciones.
      {exit.error && <span role="alert"> {exit.error.message}</span>}
    </AlertBanner>
  );
  return <Directory actor={actor} initialCompany={initialCompany} />;
}

function Directory({ actor, initialCompany }: { actor: string; initialCompany?: string }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [state, setState] = useState('all');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState(initialCompany);
  useEffect(() => setSelection(initialCompany), [initialCompany]);
  const list = useQuery({
    queryKey: ['admin-integrations', actor, 'directory', search, state, page],
    queryFn: () => getIntegrationPanel(search, state, page),
    refetchInterval: 60_000, retry: false, gcTime: 0
  });
  const data = list.isError ? undefined : list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  useEffect(() => {
    if (data && page > pages) setPage(pages);
  }, [page, data, pages]);
  const summary = data?.summary;
  const indicators = [
    { label: 'Empresas', value: summary?.total, icon: Plug, color: 'blue' },
    { label: 'Saludables', value: summary?.active, icon: CheckCircle2, color: 'emerald' },
    { label: 'En pausa', value: summary?.paused, icon: Clock3, color: 'default' },
    { label: 'Suspendidas', value: summary?.suspended, icon: PauseCircle, color: 'amber' },
    { label: 'Alertas abiertas', value: summary?.alerts, icon: Bell, color: summary?.alerts ? 'red' : 'default' },
    { label: 'Por revisar', value: summary?.pending, icon: Activity, color: 'blue' }
  ] as const;
  function closeDetail() {
    setSelection(undefined);
    if (initialCompany) void navigate({ to: '/admin', search: { tab: 'integrations' }, replace: true });
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {indicators.map(({ label, value, icon: Icon, color }) => (
          <KpiCard key={label} label={label} value={value?.toLocaleString('es-MX') ?? '—'}
            icon={<Icon className="size-4" aria-hidden="true" />} iconTone={color} className="p-3" />
        ))}
      </div>
      <SectionCard title="Integración con LibreCarga" icon={<Plug className="size-4" />}
        subtitle="Supervisa la recepción por empresa. Los envíos y reintentos se gestionan en LibreCarga."
        bodyClassName="space-y-4">
        <div className="grid items-center gap-3 sm:grid-cols-[1fr_13rem]">
          <AdminSearchInput className="w-full [&_input]:min-h-9" id="admin-integrations-search" label="Buscar integración por RFC o empresa"
            value={search} placeholder="Buscar RFC o empresa… (/)" clearAriaLabel="Limpiar búsqueda de integraciones"
            isFetching={list.isFetching} onDebouncedChange={q => { setPage(1); setSearch(q.slice(0, 180)); }} />
          <Select aria-label="Estado de integración" value={state} onChange={e => { setPage(1); setState(e.target.value); }}>
            <option value="all">Todos los estados</option>
            {Object.entries(states).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </Select>
        </div>
        {list.isPending ? <p role="status">Consultando integraciones…</p> : list.error ? (
          <AlertBanner tone="danger" action={<Button size="sm" onClick={() => void list.refetch()}>Reintentar</Button>}>
            {list.error.message}
          </AlertBanner>
        ) : data && (
          <>
            {data.items.length ? <DirectoryRows rows={data.items} open={setSelection} /> : (
              <p role="status" className="rounded-xl border border-dashed p-7 text-center text-sm text-slate-600">
                {search || state !== 'all' ? 'No hay integraciones que coincidan con los filtros.' : 'Ninguna empresa ha activado LibreCarga.'}
              </p>
            )}
            <AdminPaginationBar page={page} totalPages={pages} total={data.total} pageSize={data.pageSize}
              itemLabel="empresas" isFetching={list.isFetching} onPageChange={setPage} />
          </>
        )}
      </SectionCard>
      {selection && <IntegrationDetail key={selection} actor={actor} company={selection} close={closeDetail} />}
    </div>
  );
}

function DirectoryRows({ rows, open }: { rows: AdminLink[]; open: (id: string) => void }) {
  return (
    <div className="space-y-3 lg:space-y-0 lg:divide-y lg:divide-slate-200 lg:rounded-xl lg:border lg:border-slate-200">
      <div aria-hidden="true" className="hidden rounded-t-xl bg-slate-50 p-3 text-xs font-semibold text-slate-600 lg:grid lg:grid-cols-12 lg:gap-3">
        <span className="col-span-3">Empresa y RFC</span><span className="col-span-2">Estado</span>
        <span className="col-span-3">Último contacto</span><span className="col-span-2">En cola / fallidos</span>
      </div>
      {rows.map(row => (
        <article key={row.companyId} className="grid min-w-0 grid-cols-2 items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm lg:grid-cols-12 lg:rounded-none lg:border-0">
          <div className="col-span-2 min-w-0 lg:col-span-3">
            <h3 className="break-words font-semibold text-slate-900">{row.name}</h3>
            <span className="font-mono text-xs text-slate-600">{row.rfc}</span>
          </div>
          <div className="col-span-2 lg:col-span-2"><LinkState row={row} /></div>
          <div className="text-xs text-slate-700 lg:col-span-3">
            <span className="block text-slate-500 lg:sr-only">Último contacto</span>
            {formatAdminDateTime(row.lastContactAt)}
          </div>
          <div className="text-xs tabular-nums text-slate-700 lg:col-span-2">
            <span className="block text-slate-500 lg:sr-only">En cola / fallidos</span>
            {controlAllowed(row) && row.lastContactAt ? <>{row.queued} / <strong className={row.failed ? 'text-red-700' : ''}>{row.failed}</strong></> : '—'}
          </div>
          <Button size="sm" variant="secondary" className="col-span-2 lg:justify-self-end"
            onClick={() => open(row.companyId)} aria-label={'Ver detalle de ' + row.name}>Ver detalle</Button>
        </article>
      ))}
    </div>
  );
}
