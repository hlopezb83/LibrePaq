import { flexRender } from '@tanstack/react-table';
import { FolderTree, Loader2, Plus, Upload } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState, TableShell } from '../../components/ui';
import type { useArbolDeCuentas } from './CatalogoTable';
import { c146 } from '../../components/ui/cls';

export function ArbolDeCuentas(estado: ReturnType<typeof useArbolDeCuentas>) {
  const {
    isLoading, selectedAccountId, onSelectAccount, collapsedCodes, onOpenCreateModal,
    onTriggerImport, onResetFilters, wrapperRef, columns, table, rows, virtualRows,
    paddingTop, paddingBottom, isCatalogEmpty, isWriteBlocked
  } = estado;

  return (
    <div ref={wrapperRef} data-catalogo-table="true">
      <TableShell
        caption="Catálogo de cuentas contables SAT Anexo 24"
        stickyHeader
        isEmpty={!isLoading && rows.length === 0}
        emptyState={
          isCatalogEmpty ? (
            <EmptyState
              tone="blue"
              icon={<FolderTree className="w-6 h-6" aria-hidden="true" />}
              title="Tu catálogo de cuentas está vacío"
              description="Crea tu primera cuenta contable o importa un catálogo desde CSV, CONTPAQi o Anexo 24 XML."
              actions={
                !isWriteBlocked && (onOpenCreateModal || onTriggerImport) ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {onOpenCreateModal && (
                      <Button
                        variant="primary"
                        size="md"
                        onClick={onOpenCreateModal}
                        leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
                      >
                        Nueva Cuenta
                      </Button>
                    )}
                    {onTriggerImport && (
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={onTriggerImport}
                        leftIcon={<Upload className="w-4 h-4" aria-hidden="true" />}
                      >
                        Importar CSV / XML
                      </Button>
                    )}
                  </div>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              tone="blue"
              icon={<FolderTree className="w-6 h-6" aria-hidden="true" />}
              title="No se encontraron cuentas contables"
              description="No hay cuentas que coincidan con la búsqueda o filtros aplicados en el catálogo."
              actions={
                onResetFilters ? (
                  <ClearFiltersButton onClick={onResetFilters} />
                ) : undefined
              }
            />
          )
        }
        className="w-full max-w-full min-w-0 overflow-y-auto min-h-[240px] max-h-[calc(100dvh-280px)]"
      >
        <thead className="sticky top-0 z-10">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr
              key={headerGroup.id}
              className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 bg-slate-50"
            >
              {headerGroup.headers.map((header) => (
                <th
                  key={header.id}
                  scope="col"
                  className={`py-2 px-1.5 ${
                    header.column.id === 'actions'
                      ? 'md:sticky md:right-0 bg-slate-50 z-20 md:shadow-[-1px_0_0_#e2e8f0]'
                      : header.column.id === 'finalBalance'
                      ? 'pr-3'
                      : ''
                  }`}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className={c146}>
          {isLoading ? (
            <tr>
              <td colSpan={columns.length} className="py-12 text-center text-slate-600">
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-600"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" aria-hidden="true" />
                  <span>Cargando catálogo contable Anexo 24...</span>
                </div>
              </td>
            </tr>
          ) : (
            <>
              {paddingTop > 0 && (
                <tr data-spacer="true" aria-hidden="true" role="presentation">
                  <td data-spacer="true" style={{ height: `${paddingTop}px` }} colSpan={columns.length} />
                </tr>
              )}
              {virtualRows.map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) return null;
                const acc = row.original;
                const isSelected = selectedAccountId === acc.id;
                const isRovingTarget = isSelected || (!selectedAccountId && virtualRow.index === 0);
                const stickyActionsBg = isSelected
                  ? 'bg-blue-50'
                  : acc.level === 1
                  ? 'bg-slate-100'
                  : 'bg-white';
                return (
                  <tr
                    id={`acc-row-${acc.id}`}
                    key={row.id}
                    onClick={() => onSelectAccount(acc.id)}
                    onFocus={(e) => {
                      if (e.target === e.currentTarget) onSelectAccount(acc.id);
                    }}
                    tabIndex={isRovingTarget ? 0 : -1}
                    aria-level={acc.level}
                    aria-expanded={!acc.isAffectable ? !collapsedCodes[acc.code] : undefined}
                    aria-selected={isSelected}
                    data-selected={isSelected ? 'true' : undefined}
                    className={`transition group cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:-outline-offset-2 ${
                      isSelected
                        ? 'bg-blue-50/90 ring-1 ring-blue-500/50 shadow-2xs'
                        : acc.level === 1
                        ? 'bg-slate-100/70 font-bold hover:bg-slate-100 border-t-2 border-slate-200'
                        : acc.level === 2
                        ? 'bg-white font-semibold hover:bg-slate-50'
                        : 'bg-white hover:bg-blue-50/30'
                    }`}
                  >
                    {row.getAllCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={`py-2 px-1.5 ${
                          cell.column.id === 'actions'
                            ? `md:sticky md:right-0 z-10 ${stickyActionsBg} ${
                                isSelected ? 'group-hover:bg-blue-50' : 'group-hover:bg-slate-50'
                              } md:shadow-[-1px_0_0_#e2e8f0]`
                            : cell.column.id === 'finalBalance'
                            ? 'pr-3'
                            : ''
                        }`}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr data-spacer="true" aria-hidden="true" role="presentation">
                  <td data-spacer="true" style={{ height: `${paddingBottom}px` }} colSpan={columns.length} />
                </tr>
              )}
            </>
          )}
        </tbody>
      </TableShell>
    </div>
  );
}
