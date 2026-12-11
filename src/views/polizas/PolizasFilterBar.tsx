import { useEffect, useRef, useState } from 'react';
import { ListCollapse, ReceiptText, Sparkles } from 'lucide-react';
import {
  AlertBanner,
  Button,
  ClearFiltersButton,
  Kbd,
  PageHeader,
  SearchInput,
  SectionCard,
  SegmentedControl,
  TabBar,
  type TabBarItem
} from '../../components/ui';
import type { Poliza, PolizaType } from '../../shared/types';
import { hasPolizaCfdi, type PolizaPeriodScope } from './filterPolizas';
import { PolizasAdvancedFilterRow } from './PolizasAdvancedFilterRow';
import { PolizasHeaderActions } from './PolizasHeaderActions';
import { PolizasTotalsBar } from './PolizasTotalsBar';

export interface PolizasFilterBarProps {
  currentYear?: number;
  currentPeriod?: number;
  polizas: Poliza[];
  filteredPolizas: Poliza[];
  filterTipo: 'ALL' | PolizaType;
  setFilterTipo: (t: 'ALL' | PolizaType) => void;
  originFilter: 'ALL' | 'WITH_CFDI' | 'MANUAL';
  setOriginFilter: (o: 'ALL' | 'WITH_CFDI' | 'MANUAL') => void;
  searchQuery: string;
  setSearchQuery: (s: string) => void;
  periodScope?: PolizaPeriodScope;
  setPeriodScope?: (s: PolizaPeriodScope) => void;
  periodFrom?: number;
  setPeriodFrom?: (p: number) => void;
  periodTo?: number;
  setPeriodTo?: (p: number) => void;
  minAmount?: string;
  setMinAmount?: (v: string) => void;
  maxAmount?: string;
  setMaxAmount?: (v: string) => void;
  hasAdvancedFilters?: boolean;
  onClearFilters?: () => void;
  compactMode: boolean;
  setCompactMode: (updater: (prev: boolean) => boolean) => void;
  filteredTotals: { cargos: number; abonos: number };
  isPeriodLocked: boolean;
  isPeriod13Locked?: boolean;
  isReadOnlyClient?: boolean;
  hasPolizasToExport?: boolean;
  onNewPoliza: () => void;
  onOpenTemplatesModal?: () => void;
  onOpenImportModal?: () => void;
  onOpenAsambleaModal?: () => void;
  onOpenPedimentoModal?: () => void;
  onExportCsv: () => void;
  onPrintPdf?: () => void;
  onCloseYear: () => void | Promise<unknown>;
  isCloseYearPending: boolean;
}

export function PolizasFilterBar({
  currentYear,
  currentPeriod,
  polizas,
  filteredPolizas,
  filterTipo,
  setFilterTipo,
  originFilter,
  setOriginFilter,
  searchQuery,
  setSearchQuery,
  periodScope = 'CURRENT',
  setPeriodScope,
  periodFrom = 1,
  setPeriodFrom,
  periodTo = 12,
  setPeriodTo,
  minAmount = '',
  setMinAmount,
  maxAmount = '',
  setMaxAmount,
  hasAdvancedFilters = false,
  onClearFilters,
  compactMode,
  setCompactMode,
  filteredTotals,
  isPeriodLocked,
  isPeriod13Locked = false,
  isReadOnlyClient = false,
  hasPolizasToExport = true,
  onNewPoliza,
  onOpenTemplatesModal,
  onOpenImportModal,
  onOpenAsambleaModal,
  onOpenPedimentoModal,
  onExportCsv,
  onPrintPdf,
  onCloseYear,
  isCloseYearPending
}: PolizasFilterBarProps) {
  const hasMountedCompactRef = useRef(false);
  const [compactStatusMessage, setCompactStatusMessage] = useState('');
  useEffect(() => {
    if (!hasMountedCompactRef.current) {
      hasMountedCompactRef.current = true;
      return;
    }
    setCompactStatusMessage(
      compactMode
        ? 'Vista compacta activada: partidas contraídas.'
        : 'Vista detallada activada: todas las partidas visibles.'
    );
  }, [compactMode]);

  const tipoTabs: TabBarItem<'ALL' | PolizaType>[] = [
    { id: 'ALL', label: 'Todas', count: polizas.length },
    { id: 'INGRESO', label: 'Ingresos', count: polizas.filter((p) => p.tipo === 'INGRESO').length },
    { id: 'EGRESO', label: 'Egresos', count: polizas.filter((p) => p.tipo === 'EGRESO').length },
    { id: 'DIARIO', label: 'Diario', count: polizas.filter((p) => p.tipo === 'DIARIO').length },
    { id: 'ORDEN', label: 'Orden', count: polizas.filter((p) => p.tipo === 'ORDEN').length }
  ];

  const hasAnyFilter =
    hasAdvancedFilters || filterTipo !== 'ALL' || originFilter !== 'ALL' || searchQuery.trim() !== '';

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
                { id: 'WITH_CFDI', label: 'Con CFDI', count: polizas.filter(hasPolizaCfdi).length },
                { id: 'MANUAL', label: 'Manuales', count: polizas.filter((p) => !hasPolizaCfdi(p)).length }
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

        {searchQuery.trim() && (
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
              Filtro activo: <strong>&quot;{searchQuery}&quot;</strong> (<span className="font-mono tabular-nums">{filteredPolizas.length}</span>{' '}
              coincidencia{filteredPolizas.length === 1 ? '' : 's'})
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

        <PolizasTotalsBar
          totalCount={polizas.length}
          filteredCount={filteredPolizas.length}
          totals={filteredTotals}
          periodScope={periodScope}
          currentPeriod={currentPeriod}
          periodFrom={periodFrom}
          periodTo={periodTo}
        />
      </SectionCard>
    </>
  );
}
