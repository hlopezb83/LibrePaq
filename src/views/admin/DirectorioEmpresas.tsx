import { X } from 'lucide-react';
import { AdminPaginationBar, Button, ClearFiltersButton, SectionCard } from '../../components/ui';
import { SuperAdminCompanyDrawer } from './SuperAdminCompanyDrawer';
import { AdminCompaniesFilterBar } from './AdminCompaniesFilterBar';
import { exportCompaniesCsv } from './adminCsvExport';
import { AdminCompaniesMobileList } from './AdminCompaniesMobileList';
import type { useDirectorioEmpresas } from './SuperAdminCompaniesTab';
import { TablaEmpresas } from './TablaEmpresas';

export function DirectorioEmpresas(estado: ReturnType<typeof useDirectorioEmpresas>) {
  const {
    total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    platformRole, onDeleteCompany, isDeletingCompany, toast, copiedRfc, copyRfc, sortBy,
    sortDir, inspectingCompanyId, openDrawer, closeDrawer, sortedCompanies, ownerFilter,
    fielFilter, hasActiveFilters, ownerLabel, fielLabel, workspaceHint
  } = estado;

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

      <TablaEmpresas {...estado} />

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
