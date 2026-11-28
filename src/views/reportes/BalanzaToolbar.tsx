import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ShieldAlert } from 'lucide-react';
import { Button, Checkbox, ClearFiltersButton, SearchInput, SegmentedControl, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';

export type BalanzaLevelScope = 'ALL' | 'MAYOR' | 'SUBCUENTAS' | 'AFECTABLES';

interface BalanzaToolbarProps {
  isTrialBalanced: boolean;
  trialDiff: number;
  balanzaSearch: string;
  onSearchChange: (value: string) => void;
  levelScope: BalanzaLevelScope;
  onLevelScopeChange: (scope: BalanzaLevelScope) => void;
  hideZeroBalances: boolean;
  onToggleHideZero: (hide: boolean) => void;
  onClearFilters: () => void;
  zeroCount: number;
  filteredCount: number;
  totalCount: number;
  cancelledCount?: number;
  isExporting?: boolean;
  onExportCsv?: () => void;
  onExportXlsx?: () => void;
}

const LEVEL_OPTIONS: ReadonlyArray<{ id: BalanzaLevelScope; label: string }> = [
  { id: 'ALL', label: 'Todas' },
  { id: 'MAYOR', label: 'Solo Mayor (N1)' },
  { id: 'SUBCUENTAS', label: 'Hasta N2' },
  { id: 'AFECTABLES', label: 'Afectables (N3)' }
];

export function BalanzaToolbar({
  isTrialBalanced,
  trialDiff,
  balanzaSearch,
  onSearchChange,
  levelScope,
  onLevelScopeChange,
  hideZeroBalances,
  onToggleHideZero,
  onClearFilters,
  zeroCount,
  filteredCount,
  totalCount,
  cancelledCount = 0,
  isExporting = false,
  onExportCsv,
  onExportXlsx
}: BalanzaToolbarProps) {
  const activeFilterCount =
    (balanzaSearch.trim() ? 1 : 0) + (levelScope !== 'ALL' ? 1 : 0) + (hideZeroBalances ? 1 : 0);

  return (
    <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
      <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
        {isTrialBalanced ? (
          <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
            Sumas Iguales Verificadas ✔
          </StatusBadge>
        ) : (
          <StatusBadge tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}>
            <span>
              Diferencia en Balanza: <span className="font-mono tabular-nums">{formatCurrency(trialDiff)}</span>
            </span>
          </StatusBadge>
        )}
        {cancelledCount > 0 && (
          <StatusBadge tone="red" icon={<ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />}>
            <span>
              <span className="font-mono tabular-nums">{cancelledCount}</span> CFDI(s) cancelado(s) con póliza viva
            </span>
          </StatusBadge>
        )}
        <label htmlFor="balanza-search-input" className="visually-hidden">
          Buscar cuenta contable o agrupador SAT en la balanza
        </label>
        <SearchInput
          id="balanza-search-input"
          size="sm"
          value={balanzaSearch}
          onChange={onSearchChange}
          hintKey="/"
          aria-keyshortcuts="/"
          placeholder="Buscar cuenta o agrupador SAT..."
          aria-label="Buscar cuenta o agrupador SAT en la balanza"
          clearLabel="Limpiar búsqueda en balanza"
          containerClassName="w-full sm:w-64 no-print"
        />
        <span aria-live="polite" className="text-[11px] font-mono tabular-nums text-slate-600 no-print whitespace-nowrap">
          Mostrando {filteredCount} de {totalCount} cuentas
        </span>
        {activeFilterCount > 0 && (
          <ClearFiltersButton onClick={onClearFilters} count={activeFilterCount} className="no-print" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 no-print max-w-full">
        <SegmentedControl
          ariaLabel="Filtrar por nivel contable"
          size="sm"
          value={levelScope}
          onChange={onLevelScopeChange}
          options={LEVEL_OPTIONS}
        />

        <Checkbox
          id="balanza-hide-zero"
          checked={hideZeroBalances}
          onChange={onToggleHideZero}
          containerClassName="items-center!"
          label={
            <span className="whitespace-nowrap">
              Omitir cuentas en $0.00{zeroCount > 0 && <span className="font-mono tabular-nums"> ({zeroCount})</span>}
            </span>
          }
        />

        {onExportCsv && (
          <Button
            variant="secondary"
            size="sm"
            onClick={onExportCsv}
            leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            CSV
          </Button>
        )}
        {onExportXlsx && (
          <Button
            variant="export"
            size="sm"
            loading={isExporting}
            onClick={onExportXlsx}
            leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Excel (.XLSX)
          </Button>
        )}
      </div>
    </div>
  );
}
