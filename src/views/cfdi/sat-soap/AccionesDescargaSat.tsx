import { Lightbulb } from 'lucide-react';
import { AlertBanner, Button } from '../../../components/ui';
import { SatCelebrationSuccessCard } from './SatCelebrationSuccessCard';
import { SatRequestsHistoryCard } from './SatRequestsHistoryCard';
import { SatPendingStatusBanner } from './SatPendingStatusBanner';
import { SatSoapErrorBanner } from './SatSoapErrorBanner';
import type { useFormularioDescargaSat } from './SatSoapDownloadCard';

type Estado = ReturnType<typeof useFormularioDescargaSat>;

type Props = {
  estado: Estado;
};

export function AccionesDescargaSat({
  estado
}: Props) {
  const {
    fechaInicial, fechaFinal, modoEjecucion, soapDownloadMutation, hasCredentials,
    satRequests, isDemoCompany, onVerifyPending, isVerifyingPending, pendingCfdisCount,
    batchGroupingMode, onBatchAutoPoliza, isBatchAutoPolizaPending, isPeriodLocked,
    isReadOnlyClient, isRegimen605, setDismissedErrorId, isDateRangeInvalid, periodDownloadedCount,
    latestCompleted, totalDownloaded, pendingRequests, activePendingInPeriod,
    existingCompletedInPeriod, relevantError, downloadDisabledReason, downloadIcon,
    downloadLabel
  } = estado;
  return (
    <div className="space-y-3 pt-1">
      <Button
        variant="primary"
        size="lg"
        loading={soapDownloadMutation.isPending}
        disabled={
          soapDownloadMutation.isPending ||
          !hasCredentials ||
          Boolean(activePendingInPeriod) ||
          isDateRangeInvalid ||
          isReadOnlyClient
        }
        title={
          downloadDisabledReason ??
          `Descargar comprobantes (${fechaInicial} al ${fechaFinal})`
        }
        onClick={() => soapDownloadMutation.mutate()}
        leftIcon={downloadIcon}
        className="w-full py-3"
      >
        {downloadLabel}
      </Button>

      {existingCompletedInPeriod && !activePendingInPeriod && (
        <AlertBanner
          tone="info"
          icon={<Lightbulb className="w-4 h-4" aria-hidden="true" />}
          title="Nota de periodo:"
        >
          Este periodo ya cuenta con descarga previa (
          {periodDownloadedCount || existingCompletedInPeriod.cfdisDescargados || 0}{' '}
          comprobantes). Puedes volver a solicitar si requieres actualizar facturas emitidas
          hoy.
        </AlertBanner>
      )}

      {latestCompleted && (
        <SatCelebrationSuccessCard
          latestCompleted={latestCompleted}
          totalDownloaded={totalDownloaded}
          pendingCfdisCount={pendingCfdisCount}
          batchGroupingMode={batchGroupingMode}
          onBatchAutoPoliza={onBatchAutoPoliza}
          isBatchAutoPolizaPending={isBatchAutoPolizaPending}
          isPeriodLocked={isPeriodLocked}
          isReadOnlyClient={isReadOnlyClient}
        />
      )}

      {(!isDemoCompany || modoEjecucion === 'SAT_LIVE') && (
        <SatPendingStatusBanner
          pendingRequests={pendingRequests}
          onVerifyPending={onVerifyPending}
          isVerifyingPending={isVerifyingPending}
          isReadOnlyClient={isReadOnlyClient}
          isRegimen605={isRegimen605}
        />
      )}

      {(!isDemoCompany || modoEjecucion === 'SAT_LIVE') && pendingRequests.length === 0 && relevantError && (
        <SatSoapErrorBanner
          relevantError={relevantError}
          onDismiss={() => setDismissedErrorId(relevantError.id)}
        />
      )}

      <SatRequestsHistoryCard satRequests={satRequests} isRegimen605={isRegimen605} />
    </div>
  );
}
