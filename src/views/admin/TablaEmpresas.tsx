import { Calendar, Check, Copy, Eye } from 'lucide-react';
import { AdminTableEmptyState, Button, IconButton, StatusBadge, TableShell } from '../../components/ui';
import { CompanyFielBadge } from './CompanyFielBadge';
import { CompanyUserOwnerCell } from './CompanyUserOwnerCell';
import { formatAdminDate } from './adminFormatters';
import type { useDirectorioEmpresas } from './SuperAdminCompaniesTab';

export function TablaEmpresas(estado: ReturnType<typeof useDirectorioEmpresas>) {
  const {
    query, onQueryChange, isLoading, copiedRfc, copyRfc, openDrawer, sortedCompanies,
    hasActiveFilters, activitySortAria, createdSortAria, toggleHeaderSort, renderSortIcon
  } = estado;
  return (
    <>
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
    </>
  );
}
