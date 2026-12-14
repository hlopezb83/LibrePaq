import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Calendar, Check, Copy, Eye, X } from 'lucide-react';
import { AdminPaginationBar, AdminTableEmptyState, Button, ClearFiltersButton, IconButton, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import type {
  AdminCompaniesPageQuery,
  AdminCompanySummary,
  AdminUserSummary,
  PlatformRole
} from '../../shared/admin-types';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { CompanyFielBadge } from './CompanyFielBadge';
import { CompanyUserOwnerCell } from './CompanyUserOwnerCell';
import { SuperAdminCompanyDrawer } from './SuperAdminCompanyDrawer';
import { AdminCompaniesFilterBar } from './AdminCompaniesFilterBar';
import { formatAdminDate } from './adminFormatters';
import { exportCompaniesCsv } from './adminCsvExport';
import { enrichAndSortCompanies, type CompanySort } from './adminCompaniesHelpers';
import { AdminCompaniesMobileList } from './AdminCompaniesMobileList';

interface SuperAdminCompaniesTabProps {
  companies: AdminCompanySummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminCompaniesPageQuery;
  onQueryChange: (next: AdminCompaniesPageQuery) => void;
  users?: AdminUserSummary[];
  isLoading: boolean;
  isFetching?: boolean;
  platformRole?: PlatformRole;
  onDeleteCompany?: (companyId: string) => Promise<void> | void;
  isDeletingCompany?: boolean;
}

export function SuperAdminCompaniesTab({
  companies,
  total,
  page,
  pageSize,
  totalPages,
  query,
  onQueryChange,
  users = [],
  isLoading,
  isFetching = false,
  platformRole = 'NONE',
  onDeleteCompany,
  isDeletingCompany = false
}: SuperAdminCompaniesTabProps) {
  const toast = useToast();
  const { copiedKey: copiedRfc, copy: copyRfc } = useCopyToClipboard<string>(1800);
  const sortBy: CompanySort = query.sortBy ?? 'createdAt';
  const sortDir: 'desc' | 'asc' = query.sortDir ?? 'desc';
  const [inspectingCompanyId, setInspectingCompanyId] = useState<string | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const openDrawer = (companyId: string, trigger: HTMLButtonElement | null) => {
    lastTriggerRef.current = trigger;
    setInspectingCompanyId(companyId);
  };

  const closeDrawer = () => {
    setInspectingCompanyId(null);
    requestAnimationFrame(() => lastTriggerRef.current?.focus());
  };

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const sortedCompanies = useMemo(
    () => enrichAndSortCompanies(companies, usersById, sortBy, sortDir),
    [companies, usersById, sortBy, sortDir]
  );

  const ownerFilter = query.ownerType || 'ALL';
  const fielFilter = query.fielFilter || 'ALL';
  const hasActiveFilters = Boolean(query.search || ownerFilter !== 'ALL' || fielFilter !== 'ALL');
  const ownerLabel = ownerFilter === 'user' ? 'Usuario' : ownerFilter === 'superadmin' ? 'Superadmin' : 'Demo';
  const fielLabel = fielFilter === 'WITH_FIEL' ? 'e.firma registrada' : 'e.firma sin registrar';
  const inspectingUserId = inspectingCompanyId ? companies.find((c) => c.id === inspectingCompanyId)?.userId : undefined;
  const workspaceHint = inspectingUserId ? usersById.get(inspectingUserId)?.workspaceId : undefined;
  const activitySortAria = sortBy === 'polizasCount' || sortBy === 'cfdisCount' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  const createdSortAria = sortBy === 'createdAt' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  const toggleHeaderSort = (target: 'cfdisCount' | 'createdAt') => {
    const isSame = target === 'cfdisCount' ? sortBy === 'cfdisCount' || sortBy === 'polizasCount' : sortBy === 'createdAt';
    const nextSortBy = isSame ? sortBy : target;
    const nextDir: 'asc' | 'desc' = isSame ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    onQueryChange({ ...query, page: 1, sortBy: nextSortBy, sortDir: nextDir });
  };

  const renderSortIcon = (ariaState: 'ascending' | 'descending' | 'none') => {
    if (ariaState === 'ascending') return <ArrowUp className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />;
    if (ariaState === 'descending') return <ArrowDown className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />;
  };

  return (
    <SectionCard as="div" bodyClassName="@container/directory space-y-4">
      <AdminCompaniesFilterBar
        total={total}
        query={query}
        sortBy={sortBy}
        sortDir={sortDir}
        isFetching={isFetching}
        canExport={sortedCompanies.length > 0}
        exportCount={sortedCompanies.length}
        onQueryChange={onQueryChange}
        onExportCsv={() => {
          exportCompaniesCsv(sortedCompanies);
          const count = sortedCompanies.length;
          toast.success('CSV exportado', count === 1 ? 'Se exportó 1 empresa.' : `Se exportaron ${count} empresas de la página actual.`);
        }}
      />

      {hasActiveFilters && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]" role="region" aria-label="Filtros activos">
          <span className="text-slate-600 font-semibold">Filtros:</span>
          {query.search && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, search: '' })}
              aria-label={`Quitar filtro de búsqueda ${query.search}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="max-w-full rounded-full py-0.5 text-[11px] bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
            >
              <span className="truncate">Búsqueda: &ldquo;{query.search}&rdquo;</span>
            </Button>
          )}
          {ownerFilter !== 'ALL' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, ownerType: 'ALL' })}
              aria-label={`Quitar filtro de propietario ${ownerLabel}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="rounded-full py-0.5 text-[11px] bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200"
            >
              <span>Propietario: {ownerLabel}</span>
            </Button>
          )}
          {fielFilter !== 'ALL' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onQueryChange({ ...query, page: 1, fielFilter: 'ALL' })}
              aria-label={`Quitar filtro de ${fielLabel}`}
              rightIcon={<X className="w-3 h-3" aria-hidden="true" />}
              className="rounded-full py-0.5 text-[11px] bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200"
            >
              <span>{fielLabel}</span>
            </Button>
          )}
          <ClearFiltersButton
            label="Limpiar filtros"
            className="ml-auto"
            onClick={() => onQueryChange({ ...query, page: 1, search: '', ownerType: 'ALL', fielFilter: 'ALL' })}
          />
        </div>
      )}

      <AdminCompaniesMobileList
        companies={sortedCompanies}
        isLoading={isLoading}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', ownerType: 'ALL', fielFilter: 'ALL' })}
        copiedRfc={copiedRfc}
        onCopyRfc={(rfc, id) => void copyRfc(rfc, id)}
        onOpenDrawer={openDrawer}
      />

      <TableShell
        caption="Directorio global paginado de empresas fiscales"
        stickyHeader
        tableClassName="border-separate border-spacing-0 @max-[66rem]/directory:table-fixed @max-[66rem]/directory:[&_td]:px-1.5 @max-[66rem]/directory:[&_th]:px-1.5"
        className="relative hidden @min-[56rem]/directory:block @container max-w-full max-h-[68vh]"
      >
          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th scope="col" className="py-2.5 px-2.5 @max-[66rem]/directory:w-[17%] max-w-[190px] border-b border-slate-200 bg-slate-50 lg:sticky lg:left-0 lg:z-20 lg:border-r lg:border-slate-200">RFC / Empresa</th>
              <th scope="col" className="py-2.5 px-2.5 @max-[66rem]/directory:w-[18%] max-w-[185px] border-b border-slate-200 bg-slate-50">Usuario</th>
              <th scope="col" className="py-2.5 px-2.5 @max-[66rem]/directory:w-[13%] max-w-[165px] border-b border-slate-200 bg-slate-50">Régimen / C.P.</th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 @max-[66rem]/directory:w-[12%]">Periodo</th>
              <th scope="col" aria-sort={activitySortAria} className="@max-[66rem]/directory:w-[18%] py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => toggleHeaderSort('cfdisCount')}
                  className="inline-flex items-center gap-1 uppercase tracking-wider font-semibold hover:text-blue-700 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
                >
                  <span>Actividad / e.firma</span>
                  {renderSortIcon(activitySortAria)}
                </button>
              </th>
              <th scope="col" aria-sort={createdSortAria} className="@max-[66rem]/directory:w-[10%] py-2.5 px-2.5 border-b border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => toggleHeaderSort('createdAt')}
                  className="inline-flex items-center gap-1 uppercase tracking-wider font-semibold hover:text-blue-700 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
                >
                  <span>Creación</span>
                  {renderSortIcon(createdSortAria)}
                </button>
              </th>
              <th scope="col" className="py-2.5 px-2.5 border-b border-slate-200 bg-slate-50 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody className="text-slate-700">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={`skeleton-${idx}`} aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-4 w-28 bg-slate-200 rounded mb-1.5" /><div className="h-3 w-36 bg-slate-100 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-4 w-32 bg-slate-200 rounded mb-1" /><div className="h-3 w-24 bg-slate-100 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-3.5 w-28 bg-slate-200 rounded mb-1" /><div className="h-3 w-16 bg-slate-100 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-5 w-16 bg-slate-200 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-3.5 w-24 bg-slate-200 rounded mb-1" /><div className="h-4 w-20 bg-slate-100 rounded-full" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200"><div className="h-3.5 w-16 bg-slate-200 rounded" /></td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 text-right"><div className="h-7 w-20 bg-slate-200 rounded-xl ml-auto" /></td>
                </tr>
              ))
            ) : sortedCompanies.length === 0 ? (
              <AdminTableEmptyState
                colSpan={7}
                message="No se encontraron empresas con estos filtros."
                hasActiveFilters={hasActiveFilters}
                onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', ownerType: 'ALL', fielFilter: 'ALL' })}
              />
            ) : (
              sortedCompanies.map((c) => (
                <tr key={c.id} aria-label={`${c.name} (${c.rfc})`} className="erp-virtual-row group hover:bg-slate-50 transition">
                  <th scope="row" className="py-2.5 px-2.5 max-w-[190px] text-left font-normal border-b border-slate-200 bg-white group-hover:bg-slate-50 lg:sticky lg:left-0 lg:border-r lg:border-slate-200 z-[1]">
                    <div className="inline-flex items-center gap-1">
                      <StatusBadge tone="blue" shape="tag" className="font-mono font-bold">{c.rfc}</StatusBadge>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => void copyRfc(c.rfc, c.id)}
                        ariaLabel={`Copiar RFC ${c.rfc}`}
                        title={copiedRfc === c.id ? 'RFC copiado' : `Copiar RFC ${c.rfc}`}
                        className="hover:text-blue-700 hover:bg-blue-50"
                        icon={copiedRfc === c.id ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={(e) => openDrawer(c.id, e.currentTarget)}
                      title={c.name}
                      className="font-bold text-slate-900 hover:text-blue-700 text-left truncate block max-w-full mt-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
                    >
                      {c.name}
                    </button>
                  </th>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 max-w-[185px]"><CompanyUserOwnerCell company={c} /></td>
                  <td className="py-2.5 px-2.5 max-w-[165px] border-b border-slate-200">
                    <p className="truncate text-slate-700" title={c.regimenFiscal}>{c.regimenFiscal}</p>
                    <p className="font-mono text-[11px] text-slate-600">C.P. {c.codigoPostal}</p>
                  </td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">
                    <StatusBadge tone="slate" shape="tag" icon={<Calendar className="w-3 h-3" aria-hidden="true" />} className="font-mono">
                      P{String(c.currentPeriod).padStart(2, '0')} / {c.currentYear}
                    </StatusBadge>
                  </td>
                  <td className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-[11px] font-semibold font-mono tabular-nums text-slate-800 whitespace-normal">{(c.polizasCount ?? 0).toLocaleString('es-MX')} pól. · {(c.cfdisCount ?? 0).toLocaleString('es-MX')} CFDI</span>
                      <CompanyFielBadge company={c} />
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 text-slate-600 text-[11px] border-b border-slate-200 whitespace-nowrap">
                    {formatAdminDate(c.createdAt)}
                  </td>
                  <td className="py-2.5 px-2.5 text-right border-b border-slate-200 whitespace-nowrap">
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Eye className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
                      onClick={(e) => openDrawer(c.id, e.currentTarget)}
                      className="text-blue-700 border-blue-200 bg-blue-50 hover:bg-blue-100 @max-[66rem]/directory:[&_svg]:hidden"
                    >
                      Inspeccionar<span className="visually-hidden"> {c.name}</span>
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
      </TableShell>

      <AdminPaginationBar
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={pageSize}
        itemLabel="empresas"
        isFetching={isFetching}
        onPageChange={(nextPage) => onQueryChange({ ...query, page: nextPage })}
      />

      <span className="visually-hidden" aria-live="polite">
        {copiedRfc ? 'RFC copiado al portapapeles' : ''}
      </span>

      <SuperAdminCompanyDrawer
        companyId={inspectingCompanyId}
        platformRole={platformRole}
        workspaceIdHint={workspaceHint}
        onClose={closeDrawer}
        onDeleteCompany={onDeleteCompany}
        isDeletingCompany={isDeletingCompany}
      />
    </SectionCard>
  );
}
