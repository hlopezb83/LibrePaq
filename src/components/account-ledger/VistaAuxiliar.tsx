import { AlertTriangle, BookOpen, Download, Loader2, Printer, RefreshCw } from 'lucide-react';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { Button, EmptyState, ModalShell } from '../ui';
import { AccountLedgerKpiGrid } from './AccountLedgerKpiGrid';
import { AccountLedgerTable } from './AccountLedgerTable';
import type { useVistaAuxiliar } from './AccountLedgerModal';
import { FiltrosAuxiliar } from './FiltrosAuxiliar';

export function VistaAuxiliar(estado: ReturnType<typeof useVistaAuxiliar>) {
  const {
    accountId, dialogRef, data, isLoading, isFetching, isError, error, refetch, mesNombre,
    ledgerSearch, setLedgerSearch, filteredEntries, isExporting, requestDialogClose,
    handleGoToPoliza, handleExportCsv, handleExportXlsx
  } = estado;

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
          <FiltrosAuxiliar {...estado} />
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
