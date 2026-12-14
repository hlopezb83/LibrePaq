import { Link2 } from 'lucide-react';
import { AlertBanner, Button, Kbd } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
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
  return (
    <>
      {(selectedLines.length > 0 || selectedBookMovs.length > 0) && !isWriteLocked && (
        <AlertBanner
          tone={hasMixedBankDirections ? 'warning' : 'blue'}
          liveMode="status"
          icon={<Link2 className="w-4 h-4" aria-hidden="true" />}
          className="sticky bottom-3 z-20 shadow-md"
          action={
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => { actions.clearLineIds(); actions.clearBookMovIds(); }}
                title="Cancelar selección actual (Esc)"
              >
                <span>Limpiar Selección</span>
                <Kbd className="hidden sm:inline-flex">Esc</Kbd>
              </Button>
              {selectedLines.length > 0 && selectedBookMovs.length > 0 && (
                <Button
                  variant="primary" size="sm"
                  loading={actions.manualMatchMutation.isPending}
                  disabled={hasMixedBankDirections || manualDiff > 0.05}
                  onClick={() => actions.manualMatchMutation.mutate({ lineIds: selectedLines.map((l) => l.id), movementIds: selectedBookMovs.map((b) => b.movementId) })}
                  leftIcon={<Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  {actions.manualMatchMutation.isPending ? 'Conciliando...'
                    : selectedLines.length > 1 ? `Conciliar N:M (${selectedLines.length}×${selectedBookMovs.length})`
                    : selectedBookMovs.length > 1 ? `Conciliar N:1 (${selectedBookMovs.length})` : 'Conciliar Seleccionados'}
                </Button>
              )}
            </div>
          }
        >
          {selectedLines.length > 0 && selectedBookMovs.length > 0 ? (
            <>
              <strong>
                Paso 2 — Cruce Manual {selectedLines.length > 1 ? `N:M (${selectedLines.length}×${selectedBookMovs.length})` : selectedBookMovs.length > 1 ? `N:1 (${selectedBookMovs.length} partidas)` : '1:1'}:
              </strong>{' '}
              Banco <span className="font-mono">{selectedLines.length === 1 ? selectedLine?.referencia : `${selectedLines.length} partidas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(highlightAmount ?? fromCents(selectedLinesTotalCents))}</span>) ↔ Libros{' '}
              <span className="font-mono">{selectedBookMovs.length === 1 ? selectedBookMov?.polizaFolio : `${selectedBookMovs.length} pólizas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>)
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">· No mezcles cargos y abonos bancarios</span>
              ) : manualDiff > 0.05 ? (
                <span className="ml-2 font-semibold font-mono tabular-nums text-red-700">· Diferencia: {formatCurrency(manualDiff)} (máx. ±$0.05)</span>
              ) : null}
            </>
          ) : selectedLines.length > 0 ? (
            <>
              <strong>Paso 1 de 2:</strong>{' '}
              {selectedLines.length === 1 ? `Partida bancaria ${selectedLine?.referencia}` : `${selectedLines.length} partidas bancarias`}{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(fromCents(selectedLinesTotalCents))}</span>) seleccionada(s).
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">No mezcles cargos y abonos bancarios en una misma selección.</span>
              ) : (
                <> Ahora selecciona una o varias partidas en <strong>2. Movimientos Contables en Libros</strong>.</>
              )}
            </>
          ) : (
            <>
              <strong>Paso 1 de 2:</strong> {selectedBookMovs.length === 1 ? `Movimiento ${selectedBookMov?.polizaFolio}` : `${selectedBookMovs.length} movimientos en libros`} (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>) seleccionado(s). Ahora haz clic en la partida bancaria correspondiente en <strong>1. Estado de Cuenta Bancario</strong>.
            </>
          )}
        </AlertBanner>
      )}
    </>
  );
}
