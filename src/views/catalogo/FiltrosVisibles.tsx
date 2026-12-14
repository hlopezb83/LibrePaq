import { Filter, ShieldCheck } from 'lucide-react';
import { Button, ClearFiltersButton, SearchInput, SegmentedControl, StatusBadge, TabBar } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useFiltrosVisibles } from './CatalogoFilterBar';

export function FiltrosVisibles(estado: ReturnType<typeof useFiltrosVisibles>) {
  const {
    globalFilter, setGlobalFilter, expandAllNodes, collapseToMayor, levelFilter,
    setLevelFilter, filteredCount, totalCount, selectedType, setSelectedType, typeFilters,
    quickFilter, setQuickFilter, filteredSummaryTotals, onResetFilters, hasActiveFilters,
    hasFlatFilterActive, quickFilterPills
  } = estado;

  return (
    <div className="bg-white p-3.5 rounded-2xl border border-slate-300/90 shadow-2xs space-y-2.5 no-print">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        <div className="flex-1 min-w-0 xl:max-w-md 2xl:max-w-xl">
          <label htmlFor="search-accounts" className="visually-hidden">
            Buscar cuenta por código, nombre o código agrupador SAT
          </label>
          <SearchInput
            id="search-accounts"
            value={globalFilter}
            onChange={setGlobalFilter}
            clearLabel="Limpiar búsqueda de cuentas"
            hintKey="F3"
            aria-keyshortcuts="F3 /"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Código (102-01), nombre o SAT (F3)..."
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Expandir o contraer árbol de cuentas"
            className="inline-flex items-center gap-1.5"
          >
            <Button
              variant="secondary"
              size="sm"
              disabled={hasFlatFilterActive}
              onClick={expandAllNodes}
              title={
                hasFlatFilterActive
                  ? 'Disponible en vista de árbol sin filtros planos activos'
                  : 'Desplegar todas las subcuentas del catálogo contable (niveles 1 a 4)'
              }
              aria-label="Desplegar todas las subcuentas del catálogo contable"
            >
              Expandir Todo
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={hasFlatFilterActive}
              onClick={collapseToMayor}
              title={
                hasFlatFilterActive
                  ? 'Disponible en vista de árbol sin filtros planos activos'
                  : 'Contraer árbol contable a cuentas de Mayor (niveles 1 y 2)'
              }
              aria-label="Contraer árbol a cuentas de Mayor"
            >
              Contraer a Mayor
            </Button>
          </div>

          <SegmentedControl
            ariaLabel="Nivel de visualización del catálogo"
            value={levelFilter === 'MAYOR' ? 'MAYOR' : 'ALL'}
            onChange={(lv: 'ALL' | 'MAYOR') => setLevelFilter(lv)}
            options={[
              { id: 'ALL', label: 'Árbol' },
              { id: 'MAYOR', label: 'Mayor (N1-N2)' }
            ]}
          />

          <StatusBadge
            tone="slate"
            icon={<ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />}
            className="font-mono tabular-nums"
          >
            <strong>{filteredCount}</strong>/{totalCount}
          </StatusBadge>
        </div>
      </div>

      <TabBar
        mode="group"
        tabs={typeFilters}
        activeId={selectedType}
        onSelect={setSelectedType}
        idPrefix="catalogo-type-tab-"
        ariaLabel="Filtrar por rubro contable oficial SAT"
      />

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mr-0.5 flex items-center gap-1.5 shrink-0">
          <Filter className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
          Filtros Rápidos:
        </span>
        <TabBar
          mode="group"
          tabs={quickFilterPills}
          activeId={quickFilter}
          onSelect={setQuickFilter}
          idPrefix="catalogo-quick-filter-"
          ariaLabel="Filtros rápidos de cuentas"
          className="flex-1 min-w-0"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" aria-live="polite" className="text-slate-600 font-mono tabular-nums text-[11px]">
            Mostrando <strong>{filteredCount}</strong> cuentas en pantalla (
            <strong>{filteredSummaryTotals.countAffectable}</strong> cuentas afectables)
          </span>
          {hasActiveFilters && onResetFilters && (
            <ClearFiltersButton onClick={onResetFilters} />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-[11px]">
          <span className="text-slate-600">
            Cargos del Periodo: <strong className="text-slate-900">{formatCurrency(filteredSummaryTotals.cargos)}</strong>
          </span>
          <span className="text-slate-600">
            Abonos del Periodo: <strong className="text-slate-900">{formatCurrency(filteredSummaryTotals.abonos)}</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
