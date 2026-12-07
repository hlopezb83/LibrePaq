import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { flexRender, useTable, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { AlertBanner, Button, ClearFiltersButton, EmptyState, SectionCard, TableShell } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { useToast } from '../../context/ToastContext';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import { toCents } from '../../shared/accounting-engine';
import type { CancelledCfdiWithLivePoliza } from '../../shared/engine/three-way-tieout.helpers';
import type { AccountWithBalance, Company } from '../../shared/types';
import { exportBalanzaXlsx } from './balanzaExcelExport';
import { exportBalanzaCsvOnly, type BalanzaExportFilterOptions } from './reportesCsvExport';
import { balanzaTableFeatures, useBalanzaColumns } from './useBalanzaColumns';
import { BalanzaToolbar, type BalanzaLevelScope } from './BalanzaToolbar';
import { BalanzaTotalsFooter } from './BalanzaTotalsFooter';
import { ReportSegmentFilterBar } from './ReportSegmentFilterBar';

interface BalanzaTabProps {
  trialBalance: AccountWithBalance[];
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  onSelectAccount: (accountId: string) => void;
  cancelledCfdisWithPoliza?: ReadonlyArray<CancelledCfdiWithLivePoliza>;
  onFilterOptionsChange?: (opts: BalanzaExportFilterOptions) => void;
}

const isZeroRow = (r: AccountWithBalance) =>
  Math.abs(r.initialBalanceComputed) < 0.01 &&
  Math.abs(r.periodCharges) < 0.01 &&
  Math.abs(r.periodCredits) < 0.01 &&
  Math.abs(r.finalBalance) < 0.01;

export function BalanzaTab({
  trialBalance, company, ejercicio, periodo, mesNombre, onSelectAccount, cancelledCfdisWithPoliza = [], onFilterOptionsChange
}: BalanzaTabProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const [levelScope, setLevelScope] = useState<BalanzaLevelScope>('ALL');
  const [hideZeroBalances, setHideZeroBalances] = useState(false);
  const [balanzaSearch, setBalanzaSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');

  useEffect(() => {
    setBalanzaSearch('');
    setSorting([]);
    setSelectedSegmentId('');
  }, [company.id]);

  useEffect(() => {
    onFilterOptionsChange?.({ levelScope, omitZeroAccounts: hideZeroBalances });
  }, [levelScope, hideZeroBalances, onFilterOptionsChange]);

  const effectivePeriod = periodo ?? company.currentPeriod ?? 1;

  const { data: segments = [] } = useQuery({
    queryKey: ['business-segments', company.id],
    queryFn: () => ronda11Client.listBusinessSegments(company.id),
    enabled: Boolean(company.id)
  });

  const {
    data: segmentReports,
    isLoading: isLoadingSegment,
    isError: isSegmentError,
    error: segmentError
  } = useQuery({
    queryKey: ['reports', company.id, ejercicio, effectivePeriod, selectedSegmentId],
    queryFn: () => ronda11Client.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId),
    enabled: Boolean(company.id && selectedSegmentId)
  });

  const activeTrialBalance = selectedSegmentId && segmentReports ? segmentReports.trialBalance : trialBalance;

  const { zeroCount, trialDiff } = useMemo(() => {
    let zeros = 0;
    let initDeudorCents = 0;
    let initAcreedorCents = 0;
    let cargosCents = 0;
    let abonosCents = 0;
    let finalDeudorCents = 0;
    let finalAcreedorCents = 0;

    const codes = new Set(activeTrialBalance.map((a) => a.code));
    for (const r of activeTrialBalance) {
      if (isZeroRow(r)) zeros += 1;
      if (!r.parentCode || !codes.has(r.parentCode)) {
        cargosCents += toCents(r.periodCharges);
        abonosCents += toCents(r.periodCredits);
        if (r.nature === 'DEUDORA') {
          initDeudorCents += toCents(r.initialBalanceComputed);
          finalDeudorCents += toCents(r.finalBalance);
        } else {
          initAcreedorCents += toCents(r.initialBalanceComputed);
          finalAcreedorCents += toCents(r.finalBalance);
        }
      }
    }
    const maxDiffCents = Math.max(
      Math.abs(initDeudorCents - initAcreedorCents),
      Math.abs(cargosCents - abonosCents),
      Math.abs(finalDeudorCents - finalAcreedorCents)
    );
    return { zeroCount: zeros, trialDiff: maxDiffCents / 100 };
  }, [activeTrialBalance]);
  const isTrialBalanced = trialDiff < 0.01;

  const balanzaRows = useMemo(() => {
    const q = balanzaSearch.trim().toLowerCase();
    return activeTrialBalance.filter((r) => {
      if (levelScope === 'MAYOR' && r.level !== 1) return false;
      if (levelScope === 'SUBCUENTAS' && r.level > 2) return false;
      if (levelScope === 'AFECTABLES' && !r.isAffectable) return false;
      if (hideZeroBalances && isZeroRow(r)) return false;
      if (q && !r.code.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q) && !r.satGroupCode.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeTrialBalance, levelScope, hideZeroBalances, balanzaSearch]);

  const { filteredBalanzaTotals, rootRowsCount } = useMemo(() => {
    const visibleCodes = new Set(balanzaRows.map((r) => r.code));
    const rootRows = balanzaRows.filter((r) => !r.parentCode || !visibleCodes.has(r.parentCode));
    const totals = rootRows.reduce(
      (acc, r) => {
        if (r.nature === 'DEUDORA') {
          acc.initialDeudor += r.initialBalanceComputed;
          acc.finalDeudor += r.finalBalance;
        } else {
          acc.initialAcreedor += r.initialBalanceComputed;
          acc.finalAcreedor += r.finalBalance;
        }
        acc.cargos += r.periodCharges;
        acc.abonos += r.periodCredits;
        return acc;
      },
      { initialDeudor: 0, initialAcreedor: 0, cargos: 0, abonos: 0, finalDeudor: 0, finalAcreedor: 0 }
    );
    return { filteredBalanzaTotals: totals, rootRowsCount: rootRows.length };
  }, [balanzaRows]);

  const columns = useBalanzaColumns(onSelectAccount);
  const table = useTable({ features: balanzaTableFeatures, data: balanzaRows, columns, state: { sorting }, onSortingChange: setSorting });

  const parentRef = useRef<HTMLDivElement>(null);
  const rows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => parentRef.current, estimateSize: () => 40, overscan: 10 });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualItems.length > 0 ? (virtualItems[0]?.start ?? 0) : 0;
  const paddingBottom = virtualItems.length > 0 ? rowVirtualizer.getTotalSize() - (virtualItems[virtualItems.length - 1]?.end ?? 0) : 0;

  const handleClearFilters = () => {
    setLevelScope('ALL');
    setHideZeroBalances(false);
    setBalanzaSearch('');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || active?.isContentEditable) return;
      if ((e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey) || (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f')) {
        const input = document.getElementById('balanza-search-input') as HTMLInputElement | null;
        if (input) { e.preventDefault(); input.focus(); input.select(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const exportOpts = { levelScope, omitZeroAccounts: hideZeroBalances };

  const handleExportCsv = () => {
    toast.success(exportBalanzaCsvOnly({ company, ejercicio, periodo: effectivePeriod, trialBalance: activeTrialBalance, balanzaOptions: exportOpts }));
  };

  const handleExportXlsx = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const count = await exportBalanzaXlsx({ company, ejercicio, periodo: effectivePeriod, mesNombre, trialBalance: activeTrialBalance, options: exportOpts });
      toast.success(`Balanza exportada a Excel (${count} cuentas)`);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar la balanza a Excel.'));
    } finally {
      setIsExporting(false);
    }
  };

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
        maxHeightClassName="max-h-[min(480px,55dvh)]"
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
