import { flexRender } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { AlertBanner, Button, ClearFiltersButton, EmptyState, SectionCard, TableShell } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { BalanzaToolbar } from './BalanzaToolbar';
import { BalanzaTotalsFooter } from './BalanzaTotalsFooter';
import { ReportSegmentFilterBar } from './ReportSegmentFilterBar';
import type { useBalanza } from './BalanzaTab';

export function ContenidoBalanza(estado: ReturnType<typeof useBalanza>) {
  const {
    company, ejercicio, mesNombre, cancelledCfdisWithPoliza, navigate, levelScope,
    setLevelScope, hideZeroBalances, setHideZeroBalances, balanzaSearch, setBalanzaSearch,
    isExporting, selectedSegmentId, setSelectedSegmentId, segments, isLoadingSegment,
    isSegmentError, segmentError, activeTrialBalance, zeroCount, trialDiff, isTrialBalanced,
    filteredBalanzaTotals, rootRowsCount, table, parentRef, rows, rowVirtualizer,
    virtualItems, paddingTop, paddingBottom, handleClearFilters, handleExportCsv,
    handleExportXlsx
  } = estado;

  return (
    <SectionCard as="div" className="p-0! overflow-x-clip">
      <ReportSegmentFilterBar
        id="balanza-segment-filter"
        segments={segments}
        selectedSegmentId={selectedSegmentId}
        onSelectSegment={setSelectedSegmentId}
        isLoading={Boolean(selectedSegmentId) && isLoadingSegment}
        isError={Boolean(selectedSegmentId) && isSegmentError}
        errorMessage={isSegmentError ? toFriendlyErrorMessage(segmentError, 'No se pudo cargar la balanza del segmento.') : null}
        className="px-4 py-2.5 border-b border-slate-200 bg-white"
      />

      <BalanzaToolbar
        isTrialBalanced={isTrialBalanced} trialDiff={trialDiff}
        balanzaSearch={balanzaSearch} onSearchChange={setBalanzaSearch}
        levelScope={levelScope} onLevelScopeChange={setLevelScope}
        hideZeroBalances={hideZeroBalances} onToggleHideZero={setHideZeroBalances}
        onClearFilters={handleClearFilters} zeroCount={zeroCount}
        filteredCount={rows.length} totalCount={activeTrialBalance.length}
        cancelledCount={cancelledCfdisWithPoliza.length} isExporting={isExporting}
        onExportCsv={handleExportCsv} onExportXlsx={() => void handleExportXlsx()}
      />

      {cancelledCfdisWithPoliza.length > 0 && (
        <div className="mx-4 my-3">
          <AlertBanner tone="danger" title={`${cancelledCfdisWithPoliza.length} CFDI(s) cancelado(s) ante el SAT siguen vinculados a póliza viva`}>
            <ul className="list-disc pl-4 text-[11px] space-y-1 font-mono">
              {cancelledCfdisWithPoliza.slice(0, 8).map((c) => (
                <li key={c.uuid} className="flex flex-wrap items-center gap-1.5">
                  <CopyableChip value={c.uuid} label={`${c.uuid.slice(0, 8)}…${c.uuid.slice(-4)}`} title={c.uuid} ariaLabel={`Copiar UUID ${c.uuid}`} />
                  <span>• {c.polizaFolio ?? c.polizaId} ({c.direction}) • {formatCurrency(c.total)}</span>
                </li>
              ))}
            </ul>
          </AlertBanner>
        </div>
      )}

      <TableShell
        scrollContainerRef={parentRef}
        stickyHeader
        maxHeightClassName="max-h-[min(440px,calc(100dvh-340px))]"
        className="[scrollbar-gutter:stable]"
        caption={`Balanza de comprobación de ${company.name} en ${mesNombre} ${ejercicio}`}
      >
        <thead className="sticky top-0 z-20">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600 shadow-2xs">
              {hg.headers.map((header) => {
                const isSortable = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={isSortable ? (sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none') : undefined}
                    className="py-2.5 px-2.5 whitespace-nowrap"
                  >
                    {isSortable ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="w-full flex items-center gap-1.5 uppercase tracking-wider font-bold text-left hover:text-blue-800 transition cursor-pointer"
                      >
                        <span className="flex-1">{header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}</span>
                        <span className="text-slate-600 shrink-0" aria-hidden="true">
                          {sorted === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" /> : sorted === 'desc' ? <ArrowDown className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" /> : <ArrowUpDown className="w-3 h-3 text-slate-600" aria-hidden="true" />}
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span>{header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}</span>
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-slate-200 text-xs">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={table.getAllLeafColumns().length} className="py-6 px-4">
                <EmptyState
                  icon={<Search className="w-5 h-5" aria-hidden="true" />}
                  tone="slate"
                  title={activeTrialBalance.length === 0 ? 'La empresa aún no tiene cuentas contables' : 'Sin cuentas en la balanza'}
                  description={activeTrialBalance.length === 0 ? 'Importa o crea el catálogo de cuentas para visualizar la balanza de comprobación.' : 'No se encontraron cuentas con los filtros actuales.'}
                  actions={
                    activeTrialBalance.length === 0 ? (
                      <Button variant="primary" size="sm" onClick={() => void navigate({ to: '/cuentas' })}>
                        Ir a Catálogo de Cuentas
                      </Button>
                    ) : (
                      <ClearFiltersButton onClick={handleClearFilters} />
                    )
                  }
                />
              </td>
            </tr>
          ) : (
            <>
              {paddingTop > 0 && (
                <tr aria-hidden="true" data-spacer="true">
                  <td data-spacer="true" colSpan={table.getAllLeafColumns().length} style={{ height: `${paddingTop}px` }} />
                </tr>
              )}
              {virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) return null;
                const lvl = row.original.level;
                return (
                  <tr
                    key={row.id}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    className={lvl === 1 ? 'bg-slate-100' : lvl === 2 ? 'bg-slate-50/70' : 'hover:bg-blue-50/30'}
                  >
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="py-2 px-2.5 whitespace-nowrap">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr aria-hidden="true" data-spacer="true">
                  <td data-spacer="true" colSpan={table.getAllLeafColumns().length} style={{ height: `${paddingBottom}px` }} />
                </tr>
              )}
            </>
          )}
        </tbody>
        <BalanzaTotalsFooter
          balanzaSearch={balanzaSearch}
          levelScope={levelScope}
          onlyAffectable={levelScope !== 'ALL'}
          hideZeroBalances={hideZeroBalances}
          affectableFilteredCount={rootRowsCount}
          filteredBalanzaTotals={filteredBalanzaTotals}
        />
      </TableShell>
    </SectionCard>
  );
}
