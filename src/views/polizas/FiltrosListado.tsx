import { ListCollapse, ReceiptText, Sparkles } from 'lucide-react';
import { AlertBanner, Button, ClearFiltersButton, Kbd, PageHeader, SearchInput, SectionCard, SegmentedControl, TabBar } from '../../components/ui';
import { hasPolizaCfdi } from './filterPolizas';
import { PolizasAdvancedFilterRow } from './PolizasAdvancedFilterRow';
import { PolizasHeaderActions } from './PolizasHeaderActions';
import { PolizasTotalsBar } from './PolizasTotalsBar';
import type { useFiltrosListado } from './PolizasFilterBar';

export function FiltrosListado(estado: ReturnType<typeof useFiltrosListado>) {
  const {
    currentYear, currentPeriod, polizas, filteredPolizas, filterTipo, setFilterTipo,
    originFilter, setOriginFilter, searchQuery, setSearchQuery, periodScope, setPeriodScope,
    periodFrom, setPeriodFrom, periodTo, setPeriodTo, minAmount, setMinAmount, maxAmount,
    setMaxAmount, onClearFilters, compactMode, setCompactMode, filteredTotals, isPeriodLocked,
    isPeriod13Locked, isReadOnlyClient, hasPolizasToExport, onNewPoliza, onOpenTemplatesModal,
    onOpenImportModal, onOpenAsambleaModal, onOpenPedimentoModal, onExportCsv, onPrintPdf,
    onCloseYear, isCloseYearPending, compactStatusMessage, tipoTabs, hasAnyFilter
  } = estado;
  const count = estado.summary?.ids.length ?? filteredPolizas.length;
  const total = estado.summary?.total ?? polizas.length;
  const linked = estado.summary?.linked ?? polizas.filter(hasPolizaCfdi).length;

  return (
    <>
      <PageHeader
        title="Pólizas Contables"
        subtitle={
          <>
            Ingresos, Egresos, Diario y Cierre. Clic en cualquier cuenta para ver su{' '}
            <strong>Libro Mayor</strong>.
          </>
        }
        icon={<ReceiptText className="w-5 h-5" aria-hidden="true" />}
        iconTone="blue"
        actions={
          <PolizasHeaderActions
            currentYear={currentYear}
            currentPeriod={currentPeriod}
            isPeriodLocked={isPeriodLocked}
            isPeriod13Locked={isPeriod13Locked}
            isReadOnlyClient={isReadOnlyClient}
            isCloseYearPending={isCloseYearPending}
            hasPolizasToExport={hasPolizasToExport}
            onNewPoliza={onNewPoliza}
            onOpenTemplatesModal={onOpenTemplatesModal}
            onOpenImportModal={onOpenImportModal}
            onOpenAsambleaModal={onOpenAsambleaModal}
            onOpenPedimentoModal={onOpenPedimentoModal}
            onExportCsv={onExportCsv}
            onPrintPdf={onPrintPdf}
            onCloseYear={onCloseYear}
          />
        }
      />

      {/* Barra de Filtros, Modo Compacto, Búsqueda y Sumas Iguales */}
      <SectionCard as="div" className="p-4! no-print" bodyClassName="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <TabBar
              mode="group"
              tabs={tipoTabs}
              activeId={filterTipo}
              onSelect={setFilterTipo}
              idPrefix="poliza-tipo-tab-"
              ariaLabel="Filtrar por tipo de póliza"
              className="w-full md:w-auto after:hidden [&_.erp-tab-scroller]:flex-wrap [&_.erp-tab-scroller]:overflow-visible"
            />

            <div className="h-4 w-px bg-slate-300 mx-0.5 hidden sm:block" aria-hidden="true" />

            <SegmentedControl
              ariaLabel="Filtrar por comprobante digital"
              size="sm"
              value={originFilter}
              onChange={setOriginFilter}
              options={[
                { id: 'ALL', label: 'Todas' },
                { id: 'WITH_CFDI', label: 'Con CFDI', count: linked },
                { id: 'MANUAL', label: 'Manuales', count: total - linked }
              ]}
            />

            <Button
              variant={compactMode ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setCompactMode((prev) => !prev)}
              aria-pressed={compactMode}
              aria-keyshortcuts="Alt+C"
              title={
                compactMode
                  ? 'Mostrar todas las partidas contables de cada póliza (Atajo: Alt+C)'
                  : 'Ocultar el detalle de partidas para revisar más pólizas a la vez (Atajo: Alt+C)'
              }
              leftIcon={<ListCollapse className="w-3.5 h-3.5" aria-hidden="true" />}
              className={compactMode ? 'bg-slate-900! hover:bg-slate-800!' : ''}
            >
              <span>{compactMode ? 'Pólizas Contraídas' : 'Contraer Partidas'}</span>
              <Kbd
                tone={compactMode ? 'dark' : 'light'}
                className="hidden sm:inline-flex ml-1 text-[11px]!"
              >
                Alt+C
              </Kbd>
            </Button>
            <span className="visually-hidden" aria-live="polite" aria-atomic="true">
              {compactStatusMessage}
            </span>

            {hasAnyFilter && (
              <ClearFiltersButton
                onClick={() => {
                  if (onClearFilters) {
                    onClearFilters();
                  } else {
                    setFilterTipo('ALL');
                    setOriginFilter('ALL');
                    setSearchQuery('');
                  }
                }}
              />
            )}
          </div>

          <div className="w-full lg:w-80 shrink-0">
            <label htmlFor="polizas-search" className="visually-hidden">
              Buscar póliza por concepto, cuenta, folio o UUID
            </label>
            <SearchInput
              id="polizas-search"
              value={searchQuery}
              onChange={setSearchQuery}
              hintKey="/"
              aria-keyshortcuts="/"
              clearLabel="Limpiar búsqueda de pólizas"
              placeholder="Buscar concepto, cuenta (102-01) o UUID..."
            />
          </div>
        </div>

        {searchQuery.trim() && !estado.busy && !estado.unavailable && (
          <AlertBanner
            tone="blue"
            className="py-2! px-3! rounded-xl!"
            icon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            action={
              <Button variant="ghost" size="sm" onClick={() => setSearchQuery('')} className="text-blue-700! hover:text-blue-900!">
                Ver todas las pólizas
              </Button>
            }
          >
            <span className="font-medium">
              Filtro activo: <strong>&quot;{searchQuery}&quot;</strong> (<span className="font-mono tabular-nums">{count}</span>{' '}
              coincidencia{count === 1 ? '' : 's'})
            </span>
          </AlertBanner>
        )}

        <PolizasAdvancedFilterRow
          currentPeriod={currentPeriod}
          periodScope={periodScope}
          setPeriodScope={setPeriodScope}
          periodFrom={periodFrom}
          setPeriodFrom={setPeriodFrom}
          periodTo={periodTo}
          setPeriodTo={setPeriodTo}
          minAmount={minAmount}
          setMinAmount={setMinAmount}
          maxAmount={maxAmount}
          setMaxAmount={setMaxAmount}
        />

        {!estado.busy && !estado.unavailable && <PolizasTotalsBar
          totalCount={total}
          filteredCount={count}
          totals={filteredTotals}
          periodScope={periodScope}
          currentPeriod={currentPeriod}
          periodFrom={periodFrom}
          periodTo={periodTo}
        />}
      </SectionCard>
    </>
  );
}
