import { useState } from 'react';
import { Filter } from 'lucide-react';
import {
  Button,
  ClearFiltersButton,
  FormField,
  Kbd,
  SearchInput,
  SegmentedControl,
  Select
} from '../../components/ui';
import {
  CFDI_FORMA_PAGO_FILTERS,
  CFDI_STATUS_SAT_FILTERS,
  CFDI_TIPO_FILTERS,
  type CfdiFormaPagoFilter,
  type CfdiMetodoFilter,
  type CfdiStatusSatFilter,
  type CfdiTabFilter,
  type CfdiTipoFilter
} from '../../lib/services/cfdi-filter';

const STATUS_SAT_FILTER_OPTIONS = CFDI_STATUS_SAT_FILTERS.map((sf) => ({
  value: sf.id,
  label: sf.label
}));

export interface CfdiFilterBarProps {
  periodScope: 'CURRENT' | 'ALL';
  setPeriodScope: (scope: 'CURRENT' | 'ALL') => void;
  currentPeriod: number;
  currentYear: number;
  countInCurrentPeriod: number;
  totalCfdisCount: number;
  allYearCount?: number;
  tab: CfdiTabFilter;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  tipoFilter: CfdiTipoFilter;
  setTipoFilter: (tf: CfdiTipoFilter) => void;
  metodoFilter?: CfdiMetodoFilter;
  setMetodoFilter?: (mf: CfdiMetodoFilter) => void;
  statusSatFilter?: CfdiStatusSatFilter;
  setStatusSatFilter?: (sf: CfdiStatusSatFilter) => void;
  formaPagoFilter?: CfdiFormaPagoFilter;
  setFormaPagoFilter?: (fp: CfdiFormaPagoFilter) => void;
  filteredCount: number;
  onResetFilters?: () => void;
}

export function CfdiFilterBar({
  periodScope,
  setPeriodScope,
  currentPeriod,
  currentYear,
  countInCurrentPeriod,
  totalCfdisCount,
  allYearCount,
  tab,
  searchQuery,
  setSearchQuery,
  tipoFilter,
  setTipoFilter,
  metodoFilter = 'ALL',
  setMetodoFilter,
  statusSatFilter = 'ALL',
  setStatusSatFilter,
  formaPagoFilter = 'ALL',
  setFormaPagoFilter,
  filteredCount,
  onResetFilters
}: CfdiFilterBarProps) {
  const [showMobileAdvanced, setShowMobileAdvanced] = useState(false);

  const secondaryActiveCount = [
    tipoFilter !== 'ALL',
    metodoFilter !== 'ALL',
    statusSatFilter !== 'ALL',
    formaPagoFilter !== 'ALL'
  ].filter(Boolean).length;

  const activeFilterCount =
    secondaryActiveCount + (tab !== 'ALL' ? 1 : 0) + (searchQuery.trim().length > 0 ? 1 : 0);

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
              leftIcon={<Filter className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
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
            ariaLabel="Buscar CFDI por UUID, RFC, Razón Social o Concepto"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            hintKey="/"
            aria-keyshortcuts="/ F3"
            placeholder="Buscar RFC, emisor, concepto o UUID..."
            clearLabel="Limpiar búsqueda de comprobantes"
            containerClassName="w-full md:w-80 shrink-0"
          />
        </div>
      </div>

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
            <span className="block text-xs font-semibold text-slate-700 mb-1">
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
        <div className="flex flex-wrap items-center gap-2.5">
          <span role="status" aria-live="polite" className="text-[11px] font-mono text-slate-600">
            Mostrando <strong className="text-slate-900 tabular-nums">{filteredCount}</strong> de{' '}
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
          <span className="inline-flex items-center gap-1">
            <Kbd>Espacio</Kbd>
            <span>seleccionar</span>
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Enter</Kbd>
            <span>ver XML</span>
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="inline-flex items-center gap-1">
            <Kbd>/</Kbd>
            <span>buscar</span>
          </span>
        </div>
      </div>
    </div>
  );
}
