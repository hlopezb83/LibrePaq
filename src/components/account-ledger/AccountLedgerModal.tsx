import { AlertTriangle, BookOpen, Download, Loader2, Printer, RefreshCw } from 'lucide-react';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { MESES_SAT } from '../../shared/sat-constants';
import {
  Button,
  ClearFiltersButton,
  EmptyState,
  ModalShell,
  SearchInput,
  SectionCard,
  SegmentedControl,
  Select
} from '../ui';
import { AccountLedgerKpiGrid } from './AccountLedgerKpiGrid';
import { AccountLedgerTable } from './AccountLedgerTable';
import { useAccountLedger } from './useAccountLedger';

interface AccountLedgerModalProps {
  companyId: string;
  accountId: string | null;
  onClose: () => void;
}

type RangePresetValue = 'CURRENT' | 'YTD' | 'FULL_YEAR' | 'CUSTOM';

export function AccountLedgerModal({
  companyId,
  accountId,
  onClose
}: AccountLedgerModalProps) {
  const {
    dialogRef,
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    currentPeriod,
    mesNombre,
    periodFrom,
    setPeriodFrom,
    periodTo,
    setPeriodTo,
    effectiveFrom,
    effectiveTo,
    applyRangePreset,
    ledgerSearch,
    setLedgerSearch,
    filteredEntries,
    isExporting,
    requestDialogClose,
    handleGoToPoliza,
    handleExportCsv,
    handleExportXlsx
  } = useAccountLedger(companyId, accountId, onClose);

  const activePreset: RangePresetValue =
    effectiveFrom === currentPeriod && effectiveTo === currentPeriod
      ? 'CURRENT'
      : effectiveFrom === 1 && effectiveTo === currentPeriod
      ? 'YTD'
      : effectiveFrom === 1 && effectiveTo === 13
      ? 'FULL_YEAR'
      : 'CUSTOM';

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(accountId)}
      onClose={requestDialogClose}
      busy={isExporting}
      usePortal
      maxWidth="5xl"
      titleId="ledger-modal-title"
      closeLabel="Cerrar auxiliar de cuenta"
      icon={<BookOpen className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Tarjeta Auxiliar de Movimientos (Libro Mayor)"
      subtitle={
        data ? (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-mono font-bold text-blue-800">{data.account.code}</span>
            <strong className="text-slate-900">{data.account.name}</strong>
            <span aria-hidden="true">•</span>
            <span>
              SAT: <span className="font-mono">{data.account.satGroupCode || 'Sin SAT'}</span>
            </span>
            <span aria-hidden="true">•</span>
            <span>
              Periodo: {mesNombre} {data.ejercicio}
            </span>
          </span>
        ) : undefined
      }
      headerExtra={
        data ? (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 no-print">
            <Button
              variant="export"
              size="sm"
              loading={isExporting}
              disabled={isFetching || isExporting}
              onClick={handleExportXlsx}
              title={
                isFetching
                  ? 'Actualizando movimientos del auxiliar...'
                  : 'Descargar libro mayor en formato nativo Excel (.xlsx)'
              }
              aria-label="Exportar libro mayor en formato Excel (.XLSX)"
              leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {isExporting ? 'Generando...' : 'Excel (.XLSX)'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isFetching || isExporting}
              onClick={handleExportCsv}
              title={
                isFetching
                  ? 'Actualizando movimientos del auxiliar...'
                  : 'Descargar datos en archivo compatible con Excel (.csv) con Folio Fiscal (UUID)'
              }
              aria-label="Exportar auxiliar de movimientos en CSV con Folio Fiscal (UUID)"
            >
              CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isFetching || isExporting}
              onClick={() => window.print()}
              title={
                isFetching
                  ? 'Actualizando movimientos del auxiliar...'
                  : 'Imprimir tarjeta auxiliar de movimientos'
              }
              aria-label="Imprimir tarjeta auxiliar de movimientos"
              leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Imprimir
            </Button>
          </div>
        ) : undefined
      }
      bodyClassName="scrollable-panel space-y-4"
    >
      <div className="space-y-4">
        {!isError && (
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
        )}

        {isError ? (
          <EmptyState
            variant="card"
            tone="red"
            icon={<AlertTriangle className="w-6 h-6" aria-hidden="true" />}
            title="No fue posible consultar el auxiliar de la cuenta"
            description={toFriendlyErrorMessage(
              error,
              'Verifica tu conexión e intenta nuevamente.'
            )}
            actions={
              <Button
                variant="danger"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => void refetch()}
              >
                Reintentar
              </Button>
            }
          />
        ) : isLoading || !data ? (
          <div
            role="status"
            aria-live="polite"
            className="p-10 text-center text-xs text-slate-600 flex items-center justify-center gap-2"
          >
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
            <span>Consultando movimientos auxiliares y calculando saldo progresivo...</span>
          </div>
        ) : (
          <>
            <AccountLedgerKpiGrid data={data} mesNombre={mesNombre} />

            <AccountLedgerTable
              data={data}
              mesNombre={mesNombre}
              filteredEntries={filteredEntries}
              ledgerSearch={ledgerSearch}
              onClearSearch={() => setLedgerSearch('')}
              onGoToPoliza={handleGoToPoliza}
            />
          </>
        )}
      </div>
    </ModalShell>
  );
}
