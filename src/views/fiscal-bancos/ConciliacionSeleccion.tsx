import { FolioEnLibros } from './FolioEnLibros';
import { EnlaceAcuse } from '../../components/EnlaceAcuse';
import { Link2 } from 'lucide-react';
import { AlertBanner, Button, Kbd } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { fromCents } from '../../shared/engine/invariants-and-math';
import type { usePanelConciliacion } from './ConciliacionBancosTab';

type Estado = ReturnType<typeof usePanelConciliacion>;

type Props = {
  estado: Estado;
};

export function ConciliacionSeleccion({
  estado
}: Props) {
  const {
    isWriteLocked, actions, selectedLines, selectedLine, selectedBookMovs, selectedBookMov,
    hasMixedBankDirections, selectedLinesTotalCents, selectedBooksSum, highlightAmount,
    manualDiff
  } = estado;
  const individual = estado.props.requiresReview && (selectedLines.length > 1 || selectedBookMovs.length > 1);
  return (
    <>
      {(selectedLines.length > 0 || selectedBookMovs.length > 0) && !isWriteLocked && (
        <AlertBanner
          tone={individual || hasMixedBankDirections ? 'warning' : 'blue'}
          liveMode="status"
          icon={<Link2 className="w-4 h-4" aria-hidden="true" />}
          className="sticky bottom-3 z-20 shadow-md max-sm:p-2! max-lg:[&>div]:flex-col max-lg:[&>div]:items-stretch max-lg:[&>div>div]:max-w-full max-lg:[&>div>div]:flex-wrap max-sm:[&>div>div:first-child>div:first-child]:hidden"
          action={
            <div className="flex items-center flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={actions.manualMatchMutation.isPending}
                onClick={() => { actions.clearLineIds(); actions.clearBookMovIds(); }}
                title="Cancelar selección actual (Esc)"
              >
                <span>Limpiar Selección</span>
                <Kbd className="hidden sm:inline-flex">Esc</Kbd>
              </Button>
              {!individual && selectedLines.length > 0 && selectedBookMovs.length > 0 && (
                <Button
                  variant="primary" size="sm"
                  loading={actions.manualMatchMutation.isPending}
                  disabled={estado.refreshing || actions.manualMatchMutation.isPending || hasMixedBankDirections || manualDiff > 0.05}
                  onClick={() => actions.manualMatchMutation.mutate({ lineIds: selectedLines.map((l) => l.id), movementIds: selectedBookMovs.map((b) => b.movementId) })}
                  leftIcon={<Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  {actions.manualMatchMutation.isPending ? 'Conciliando...'
                    : selectedLines.length > 1 ? `Conciliar N:M (${selectedLines.length}×${selectedBookMovs.length})`
                    : selectedBookMovs.length > 1 ? `Conciliar N:1 (${selectedBookMovs.length})` : `Conciliar ${formatCurrency(selectedLinesTotalCents / 100)}`}
                </Button>
              )}
            </div>
          }
        >
          {selectedLines.length === 1 && selectedLine && <div className="flex flex-wrap gap-x-2 font-semibold">
            <span>{estado.reconData?.account.name} · {formatShortDate(selectedLine.fecha)}</span>
            {estado.props.statementScope && estado.props.actor && <EnlaceAcuse scope={estado.props.statementScope}
              actor={estado.props.actor} line={selectedLine} />}
          </div>}
          {individual ? <div className="space-y-1">
            <strong>Esta empresa concilia una partida a la vez.</strong>
            <p>Selecciona un movimiento de Banco y uno de Libros del mismo importe.</p>
            {selectedLines.length > 1 && selectedBookMovs.length === 1 && selectedBookMov && !hasMixedBankDirections &&
              manualDiff === 0 && <p>Si la póliza agrupa los {selectedLines.length} {estado.isDepositLine ? 'depósitos' : 'retiros'} en
                una partida de {formatCurrency(selectedBooksSum)}, revisa el desglose en{' '}
                <FolioEnLibros companyId={estado.companyId} row={selectedBookMov} />.</p>}
          </div> : selectedLines.length > 0 && selectedBookMovs.length > 0 ? (
            <>
              Banco <span className="font-mono">{selectedLines.length === 1 ? selectedLine?.referencia : `${selectedLines.length} partidas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(highlightAmount ?? fromCents(selectedLinesTotalCents))}</span>) ↔ Libros{' '}
              <span className="font-mono">{selectedBookMovs.length === 1 ? selectedBookMov?.polizaFolio : `${selectedBookMovs.length} partidas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>)
              {selectedBookMovs.length === 1 && <span className="block max-h-14 overflow-auto wrap-anywhere">{selectedBookMov?.concepto}</span>}
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">· No mezcles cargos y abonos bancarios</span>
              ) : manualDiff > 0.05 ? (
                <span className="ml-2 font-semibold font-mono tabular-nums text-red-700">· Diferencia: {formatCurrency(manualDiff)} (máx. ±$0.05)</span>
              ) : <strong className="ml-1">Diferencia del cruce {formatCurrency(manualDiff)}</strong>}
            </>
          ) : selectedLines.length > 0 ? (
            <>
              <strong>Paso 1 de 2:</strong>{' '}
              {selectedLines.length === 1 ? `Partida bancaria ${selectedLine?.referencia}` : `${selectedLines.length} partidas bancarias`}{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(fromCents(selectedLinesTotalCents))}</span>).
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">No mezcles cargos y abonos bancarios en una misma selección.</span>
              ) : (
                <> Marca la contrapartida en <strong>Libros</strong>.</>
              )}
            </>
          ) : (
            <>
              <strong>Paso 1 de 2:</strong> {selectedBookMovs.length === 1 ? `Movimiento ${selectedBookMov?.polizaFolio}` : `${selectedBookMovs.length} movimientos en libros`} (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>) · Marca la partida correspondiente en <strong>Banco</strong>.
            </>
          )}
        </AlertBanner>
      )}
    </>
  );
}
