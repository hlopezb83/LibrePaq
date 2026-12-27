import { ArrowDownWideNarrow, ArrowUpNarrowWide, Building2, Download } from 'lucide-react';
import { AdminSearchInput, Button, SegmentedControl, Select } from '../../components/ui';
import type { AdminCompaniesPageQuery } from '../../shared/admin-types';
import type { CompanySort } from './adminCompaniesHelpers';
import { c6, c8 } from '../../components/ui/cls';

interface AdminCompaniesFilterBarProps {
  total: number;
  query: AdminCompaniesPageQuery;
  sortBy: CompanySort;
  sortDir: 'asc' | 'desc';
  isFetching: boolean;
  canExport: boolean;
  exportCount: number;
  onQueryChange: (next: AdminCompaniesPageQuery) => void;
  onExportCsv: () => void;
}

const OWNER_FILTERS = [
  { id: 'ALL', label: 'Todos' },
  { id: 'user', label: 'Usuario' },
  { id: 'superadmin', label: 'Superadmin' },
  { id: 'demo', label: 'Demo' }
] as const;

const FIEL_FILTERS = [
  { id: 'ALL', label: 'Todas' },
  { id: 'WITH_FIEL', label: 'Registrada', title: 'Incluye certificados vigentes y vencidos' },
  { id: 'WITHOUT_FIEL', label: 'Sin registrar' }
] as const;

export function AdminCompaniesFilterBar({
  total,
  query,
  sortBy,
  sortDir,
  isFetching,
  canExport,
  exportCount,
  onQueryChange,
  onExportCsv
}: AdminCompaniesFilterBarProps) {
  const ownerFilter = query.ownerType || 'ALL';
  const fielFilter = query.fielFilter || 'ALL';

  const labelClass = 'text-xs font-semibold text-slate-700';
  const controlClass = 'w-full [&>button]:flex-auto [&>button]:px-1.5 [&>button]:min-h-7';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-3 @min-[40rem]/directory:grid-cols-[1fr_minmax(15rem,34%)_auto]">
        <div className="flex items-center gap-3">
          <span className="hidden @min-[28rem]/directory:flex size-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50">
            <Building2 className="size-5 text-emerald-700" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm @min-[40rem]/directory:text-base font-bold text-slate-900">Directorio de empresas</h2>
            <p role="status" aria-live="polite" className="text-xs tabular-nums text-slate-600">
              {isFetching ? 'Actualizando resultados…' : total === 1 ? '1 empresa encontrada' : `${total.toLocaleString('es-MX')} empresas encontradas`}
            </p>
          </div>
        </div>
        <AdminSearchInput
          id="admin-companies-search"
          label="Buscar por RFC, razón social o correo electrónico"
          value={query.search || ''}
          onDebouncedChange={(search) => onQueryChange({ ...query, page: 1, search })}
          placeholder="Buscar RFC, empresa o correo… (/)"
          clearAriaLabel="Limpiar búsqueda de empresas"
          isFetching={isFetching}
          className="row-start-2 col-span-2 @min-[40rem]/directory:row-start-1 @min-[40rem]/directory:col-start-2 @min-[40rem]/directory:col-span-1 [&_input]:min-h-9"
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={!canExport || isFetching}
          title={isFetching ? 'Espera a que se actualicen los resultados' : !canExport ? 'No hay empresas para exportar' : `Exportar la página actual en CSV (${exportCount})`}
          leftIcon={<Download className="size-3.5" aria-hidden="true" />}
          onClick={onExportCsv}
          className="min-h-9"
        >
          Exportar CSV
        </Button>
      </div>

      <div className="grid gap-3 @min-[38rem]/directory:grid-cols-2 @min-[52rem]/directory:grid-cols-[1.15fr_1fr_0.8fr]">
        <div className="space-y-1.5">
          <p className={labelClass}>Propietario</p>
          <SegmentedControl
            size="sm"
            ariaLabel="Filtrar empresas por propietario"
            options={OWNER_FILTERS}
            value={ownerFilter}
            className={controlClass}
            onChange={(ownerType) => onQueryChange({ ...query, page: 1, ownerType })}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex h-4 items-center justify-between gap-1">
            <p className={labelClass}>e.firma</p>
            <span className={c8}>«Registrada» incluye vencidas</span>
          </div>
          <SegmentedControl
            size="sm"
            ariaLabel="Filtrar por registro de e.firma, incluidas las vencidas"
            options={FIEL_FILTERS}
            value={fielFilter}
            className={controlClass}
            onChange={(nextFielFilter) => onQueryChange({ ...query, page: 1, fielFilter: nextFielFilter })}
          />
        </div>
        <div className="space-y-1.5 @min-[38rem]/directory:col-span-2 @min-[52rem]/directory:col-span-1">
          <label htmlFor="admin-companies-sort" className={`block ${labelClass}`}>Ordenar por</label>
          <div className={c6}>
            <Select
              size="sm"
              id="admin-companies-sort"
              value={sortBy}
              onChange={(e) => onQueryChange({ ...query, page: 1, sortBy: e.target.value as CompanySort, sortDir })}
              className="min-h-[38px] w-full font-semibold text-slate-700"
              containerClassName="flex-1"
            >
              <option value="createdAt">Fecha de creación</option>
              <option value="polizasCount">Pólizas</option>
              <option value="cfdisCount">CFDI</option>
            </Select>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onQueryChange({ ...query, page: 1, sortBy, sortDir: sortDir === 'desc' ? 'asc' : 'desc' })}
              aria-label={`Cambiar orden a ${sortDir === 'desc' ? 'ascendente' : 'descendente'}`}
              title={sortDir === 'desc' ? 'Orden descendente (clic para cambiar a ascendente)' : 'Orden ascendente (clic para cambiar a descendente)'}
              className="size-[38px] shrink-0 px-2"
            >
              {sortDir === 'desc' ? (
                <ArrowDownWideNarrow className="size-4" aria-hidden="true" />
              ) : (
                <ArrowUpNarrowWide className="size-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
