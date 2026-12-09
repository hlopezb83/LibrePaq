import { RefreshCw } from 'lucide-react';
import { AlertBanner, Button } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { fromCents } from '../../shared/accounting-engine';
import type { Dia17SyncComparison } from '../../shared/engine/dia17-annual-sync';

interface DeclaracionAnualSyncBannersProps {
  ejercicio: number;
  isPersonaFisica: boolean;
  isReadOnly: boolean;
  isSyncing?: boolean;
  provisionalSync?: Dia17SyncComparison;
  onSyncDia17Provisional?: () => void;
  showCucaSuggestion: boolean;
  suggestedCucaAportacionesCents: number;
  onApplyCucaSuggestion: () => void;
}

export function DeclaracionAnualSyncBanners({
  ejercicio,
  isPersonaFisica,
  isReadOnly,
  isSyncing = false,
  provisionalSync,
  onSyncDia17Provisional,
  showCucaSuggestion,
  suggestedCucaAportacionesCents,
  onApplyCucaSuggestion
}: DeclaracionAnualSyncBannersProps) {
  return (
    <>
      {provisionalSync?.hasDiscrepancy && (
        <AlertBanner tone="warning" title="Diferencia en Pagos Provisionales vs. Cédula Día 17">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Día 17 acumula <strong className="font-mono">{formatCurrency(fromCents(provisionalSync.suggestedCents))}</strong>{' '}
              en pagos provisionales (diferencia de <strong className="font-mono">{formatCurrency(fromCents(provisionalSync.deltaCents))}</strong>).
            </span>
            {!isReadOnly && onSyncDia17Provisional && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={isSyncing}
                disabled={isSyncing || isReadOnly}
                onClick={onSyncDia17Provisional}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                {isSyncing ? 'Sincronizando...' : 'Sincronizar desde Día 17'}
              </Button>
            )}
          </div>
        </AlertBanner>
      )}

      {!isPersonaFisica && showCucaSuggestion && suggestedCucaAportacionesCents > 0 && (
        <AlertBanner tone="info" title="Movimientos detectados en Capital Social (SAT 301)">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Se detectaron{' '}
              <strong className="font-mono">{formatCurrency(fromCents(suggestedCucaAportacionesCents))}</strong>{' '}
              de aportaciones netas en cuentas 301 durante {ejercicio}. Si corresponden a aportaciones en efectivo (Art. 78 LISR), puedes aplicarlas a CUCA.
            </span>
            {!isReadOnly && (
              <Button type="button" variant="secondary" size="sm" onClick={onApplyCucaSuggestion}>
                Aplicar a Aportaciones CUCA
              </Button>
            )}
          </div>
        </AlertBanner>
      )}
    </>
  );
}
