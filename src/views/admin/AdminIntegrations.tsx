import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Activity, Bell, CheckCircle2, Clock3, PauseCircle, Plug } from 'lucide-react';
import { AdminPaginationBar, AdminSearchInput, AlertBanner, Button, EmptyState, KpiCard, LoadingState, SectionCard, Select, TableShell } from '../../components/ui';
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
  if (session.isPending) return <LoadingState title="Verificando sesión…" />;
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
        {list.isPending ? <LoadingState title="Consultando integraciones…" /> : list.error ? (
          <AlertBanner tone="danger" action={<Button size="sm" onClick={() => void list.refetch()}>Reintentar</Button>}>
            {list.error.message}
          </AlertBanner>
        ) : data && (
          <>
            {data.items.length ? <DirectoryRows rows={data.items} open={setSelection} /> : (
              <EmptyState
                variant="dashed"
                tone="slate"
                icon={<Plug className="size-5" aria-hidden="true" />}
                title={search || state !== 'all' ? 'No hay integraciones que coincidan con los filtros.' : 'Ninguna empresa ha activado LibreCarga.'}
              />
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
    <TableShell
      caption="Directorio de integraciones con LibreCarga"
      stickyHeader
      className="max-h-[68vh] rounded-xl border border-slate-200"
      tableClassName="border-separate border-spacing-0"
    >
      <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
        <tr>
          <th scope="col" className="py-2.5 px-3 border-b border-slate-200 bg-slate-50">Empresa y RFC</th>
          <th scope="col" className="py-2.5 px-3 border-b border-slate-200 bg-slate-50">Estado</th>
          <th scope="col" className="py-2.5 px-3 border-b border-slate-200 bg-slate-50">Último contacto</th>
          <th scope="col" className="py-2.5 px-3 border-b border-slate-200 bg-slate-50">En cola / fallidos</th>
          <th scope="col" className="py-2.5 px-3 border-b border-slate-200 bg-slate-50 text-right">Acciones</th>
        </tr>
      </thead>
      <tbody className="text-slate-700 text-xs">
        {rows.map(row => (
          <tr key={row.companyId} className="hover:bg-slate-50/80 transition">
            <th scope="row" className="py-2.5 px-3 border-b border-slate-200 text-left font-normal">
              <div className="font-semibold text-slate-900 break-words">{row.name}</div>
              <span className="font-mono text-xs text-slate-600">{row.rfc}</span>
            </th>
            <td className="py-2.5 px-3 border-b border-slate-200"><LinkState row={row} /></td>
            <td className="py-2.5 px-3 border-b border-slate-200 whitespace-nowrap text-xs text-slate-700">
              {formatAdminDateTime(row.lastContactAt)}
            </td>
            <td className="py-2.5 px-3 border-b border-slate-200 whitespace-nowrap text-xs tabular-nums text-slate-700">
              {controlAllowed(row) && row.lastContactAt ? <>{row.queued} / <strong className={row.failed ? 'text-red-700' : ''}>{row.failed}</strong></> : '—'}
            </td>
            <td className="py-2.5 px-3 border-b border-slate-200 text-right whitespace-nowrap">
              <Button size="sm" variant="secondary" onClick={() => open(row.companyId)} aria-label={'Ver detalle de ' + row.name}>
                Ver detalle
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}
