import { Filter } from 'lucide-react';
import { Button, ClearFiltersButton, FormField, Kbd, SearchInput, SegmentedControl, Select } from '../../components/ui';
import { CFDI_FORMA_PAGO_FILTERS, CFDI_STATUS_SAT_FILTERS, CFDI_TIPO_FILTERS, type CfdiFormaPagoFilter, type CfdiStatusSatFilter, type CfdiTipoFilter } from '../../lib/services/cfdi-filter';
import type { useFiltrosCfdi } from './CfdiFilterBar';
import { c163, c181, c186, c24, c49, c78 } from '../../components/ui/cls';

const STATUS_SAT_FILTER_OPTIONS = CFDI_STATUS_SAT_FILTERS.map((sf) => ({
  value: sf.id,
  label: sf.label
}));

export function FiltrosCfdi(estado: ReturnType<typeof useFiltrosCfdi>) {
  const {
    periodScope, setPeriodScope, currentPeriod, currentYear, countInCurrentPeriod,
    totalCfdisCount, allYearCount, searchQuery, setSearchQuery, tipoFilter, setTipoFilter,
    metodoFilter, setMetodoFilter, statusSatFilter, setStatusSatFilter, formaPagoFilter,
    setFormaPagoFilter, filteredCount, onResetFilters, showMobileAdvanced,
    setShowMobileAdvanced, secondaryActiveCount, activeFilterCount
  } = estado;

  return (
    <div className="bg-white p-4 rounded-2xl border border-slate-300/90 shadow-2xs space-y-3 w-full min-w-0 max-w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 w-full min-w-0">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <SegmentedControl
            ariaLabel="Alcance temporal de comprobantes"
            size="md"
            value={periodScope}
            onChange={setPeriodScope}
            options={[
              {
                id: 'CURRENT',
                label: `Periodo P${String(currentPeriod).padStart(2, '0')}`,
                count: countInCurrentPeriod,
                title: `Ver únicamente comprobantes del Periodo P${String(currentPeriod).padStart(2, '0')}/${currentYear}`
              },
              {
                id: 'ALL',
                label: `Todo ${currentYear}`,
                count: allYearCount ?? totalCfdisCount,
                title: `Ver todos los comprobantes del ejercicio ${currentYear}`
              }
            ]}
          />

          <div className="flex items-center gap-2 md:hidden">
            <Button
              variant="secondary"
              size="md"
              aria-expanded={showMobileAdvanced}
              aria-controls="cfdi-advanced-filters"
              aria-label={`Filtros avanzados${secondaryActiveCount > 0 ? `, ${secondaryActiveCount} activos` : ''}`}
              title="Mostrar u ocultar filtros avanzados (Tipo SAT, Método de Pago, Estatus SAT y Forma de Pago)"
              onClick={() => setShowMobileAdvanced((v) => !v)}
              leftIcon={<Filter className={c24} aria-hidden="true" />}
            >
              Filtros{secondaryActiveCount > 0 ? ` (${secondaryActiveCount})` : ''}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <SearchInput
            id="add-search"
            value={searchQuery}
            onChange={setSearchQuery}
            ariaLabel="Buscar CFDI por folio, UUID, RFC, razón social o concepto"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            hintKey="/"
            aria-keyshortcuts="/ F3"
            placeholder="Buscar folio, RFC, emisor, concepto o UUID…"
            clearLabel="Limpiar búsqueda de comprobantes"
            containerClassName="w-full md:w-80 shrink-0"
          />
        </div>
      </div>

      {periodScope === 'CURRENT' && /^(p-?\d+|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.test(searchQuery.trim()) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <span>Los REP se encuentran por la fecha del pago, aunque se hayan emitido después.</span>
          <Button variant="secondary" size="sm" onClick={() => setPeriodScope('ALL')}>
            Buscar en todo {currentYear}
          </Button>
        </div>
      )}
      <div
        id="cfdi-advanced-filters"
        className={`${showMobileAdvanced ? 'grid' : 'hidden md:grid'} grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2.5 border-t border-slate-100`}
      >
        <FormField label="Tipo SAT" htmlFor="cfdi-filter-tipo">
          <Select
            id="cfdi-filter-tipo"
            value={tipoFilter}
            onChange={(e) => setTipoFilter(e.target.value as CfdiTipoFilter)}
          >
            {CFDI_TIPO_FILTERS.map((tf) => (
              <option key={tf.id} value={tf.id}>
                {tf.label}
              </option>
            ))}
          </Select>
        </FormField>

        {setMetodoFilter && (
          <div>
            <span className={c181}>
              Método de Pago
            </span>
            <SegmentedControl
              ariaLabel="Filtrar por método de pago PUE o PPD"
              value={metodoFilter}
              onChange={setMetodoFilter}
              fullWidth
              options={[
                { id: 'ALL', label: 'Todos' },
                { id: 'PUE', label: 'PUE' },
                { id: 'PPD', label: 'PPD' }
              ]}
            />
          </div>
        )}

        {setStatusSatFilter && (
          <FormField label="Estatus SAT" htmlFor="cfdi-filter-status-sat">
            <Select
              id="cfdi-filter-status-sat"
              value={statusSatFilter}
              onChange={(e) => setStatusSatFilter(e.target.value as CfdiStatusSatFilter)}
            >
              {STATUS_SAT_FILTER_OPTIONS.map((sf) => (
                <option key={sf.value} value={sf.value}>
                  {sf.label}
                </option>
              ))}
            </Select>
          </FormField>
        )}

        {setFormaPagoFilter && (
          <FormField label="Forma de Pago" htmlFor="cfdi-filter-forma-pago">
            <Select
              id="cfdi-filter-forma-pago"
              value={formaPagoFilter}
              onChange={(e) => setFormaPagoFilter(e.target.value as CfdiFormaPagoFilter)}
            >
              {CFDI_FORMA_PAGO_FILTERS.map((fp) => (
                <option key={fp.id} value={fp.id}>
                  {fp.label}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
        <div className={c186}>
          <span role="status" aria-live="polite" className={c78}>
            Mostrando <strong className={c163}>{filteredCount}</strong> de{' '}
            <span className="tabular-nums">{totalCfdisCount}</span> comprobantes
          </span>

          {activeFilterCount > 0 && onResetFilters && (
            <ClearFiltersButton count={activeFilterCount} onClick={onResetFilters} />
          )}
        </div>

        <div
          aria-label="Atajos de teclado disponibles en la Bóveda ADD"
          className="hidden md:inline-flex items-center gap-2 text-[11px] text-slate-600"
        >
          <span className={c49}>
            <Kbd>Espacio</Kbd>
            <span>seleccionar</span>
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className={c49}>
            <Kbd>Enter</Kbd>
            <span>ver XML</span>
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className={c49}>
            <Kbd>/</Kbd>
            <span>buscar</span>
          </span>
        </div>
      </div>
    </div>
  );
}
