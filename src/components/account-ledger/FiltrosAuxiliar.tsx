import { Loader2 } from 'lucide-react';
import { MESES_SAT } from '../../shared/sat-constants';
import { ClearFiltersButton, SearchInput, SectionCard, SegmentedControl, Select } from '../ui';
import type { useVistaAuxiliar } from './AccountLedgerModal';
import { type RangePresetValue } from './rangoAuxiliar';

export function FiltrosAuxiliar(estado: ReturnType<typeof useVistaAuxiliar>) {
  const {
    data, isFetching, currentPeriod, periodFrom, setPeriodFrom, periodTo, setPeriodTo,
    effectiveFrom, effectiveTo, applyRangePreset, ledgerSearch, setLedgerSearch,
    filteredEntries, activePreset
  } = estado;
  return (
    <>
      <SectionCard
        as="div"
        className="p-2.5! bg-slate-50! border-slate-200! rounded-xl! no-print"
        bodyClassName="flex flex-wrap items-center justify-between gap-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <SearchInput
            size="sm"
            autoFocus
            value={ledgerSearch}
            onChange={setLedgerSearch}
            containerClassName="flex-1 min-w-[180px] max-w-xs"
            aria-label="Filtrar por concepto, referencia o Folio Fiscal (UUID) en el auxiliar"
            clearLabel="Limpiar búsqueda en auxiliar"
            placeholder="Filtrar concepto, ref. o UUID..."
          />

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <label htmlFor="ledger-period-from" className="font-semibold text-slate-600">
              De:
            </label>
            <Select
              id="ledger-period-from"
              size="sm"
              value={periodFrom}
              onChange={(e) => setPeriodFrom(Number(e.target.value))}
              className="font-mono"
            >
              {MESES_SAT.map((m) => (
                <option key={m.periodo} value={m.periodo}>
                  {m.corto}
                </option>
              ))}
            </Select>
            <label htmlFor="ledger-period-to" className="font-semibold text-slate-600">
              A:
            </label>
            <Select
              id="ledger-period-to"
              size="sm"
              value={periodTo}
              onChange={(e) => setPeriodTo(Number(e.target.value))}
              className="font-mono"
            >
              {MESES_SAT.map((m) => (
                <option key={m.periodo} value={m.periodo}>
                  {m.corto}
                </option>
              ))}
            </Select>
          </div>

          <SegmentedControl<RangePresetValue>
            ariaLabel="Atajos de rango de periodos"
            size="sm"
            value={activePreset}
            onChange={(next) => {
              if (next !== 'CUSTOM') applyRangePreset(next);
            }}
            options={[
              { id: 'CURRENT', label: 'Mes actual' },
              { id: 'YTD', label: 'Ene–Actual' },
              { id: 'FULL_YEAR', label: 'Todo el año' }
            ]}
          />

          {(ledgerSearch.trim().length > 0 || effectiveFrom !== currentPeriod || effectiveTo !== currentPeriod) && (
            <ClearFiltersButton
              onClick={() => {
                setLedgerSearch('');
                applyRangePreset('CURRENT');
              }}
            />
          )}
        </div>

        <div
          aria-live="polite"
          className="text-slate-600 text-[11px] font-medium inline-flex items-center gap-1.5 tabular-nums"
        >
          {isFetching && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" aria-hidden="true" />
          )}
          {data ? (
            ledgerSearch.trim() ? (
              <span>
                Mostrando <strong>{filteredEntries.length}</strong> de {data.entries.length}{' '}
                movimientos
              </span>
            ) : (
              <span>
                Total de movimientos: <strong>{data.entries.length}</strong>
              </span>
            )
          ) : (
            <span>Consultando periodo...</span>
          )}
        </div>
      </SectionCard>
    </>
  );
}
