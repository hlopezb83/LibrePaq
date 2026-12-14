import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Clock, CloudDownload } from 'lucide-react';
import type { BatchPolizaGroupingMode } from '../../../shared/engine/auto-poliza-types';
import type { SatDownloadRequestRecord } from '../../../shared/types';
import { getCurrentFiscalPeriod, getTodayLocalIso } from '../../../shared/date-utils';
import { getSatDownloadDisabledReason } from './satErrorTranslator';
import { summarizeSatRequestsForRange } from './satSoapHelpers';
import { getSatDownloadButtonLabel } from './satTipoLabels';
import { FormularioDescargaSatContenido } from './FormularioDescargaSatContenido';

interface SatSoapDownloadCardProps {
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
  setTipoSolicitud: (val: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS') => void;
  fechaInicial: string;
  setFechaInicial: (val: string) => void;
  fechaFinal: string;
  setFechaFinal: (val: string) => void;
  modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  setModoEjecucion: (val: 'SAT_LIVE' | 'SANDBOX_CRYPTO') => void;
  soapDownloadMutation: { isPending: boolean; mutate: () => void };
  hasCredentials: boolean;
  satRequests: SatDownloadRequestRecord[];
  isDemoCompany?: boolean;
  onVerifyPending?: () => void;
  isVerifyingPending?: boolean;
  currentYear?: number;
  currentPeriod?: number;
  pendingCfdisCount?: number;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onBatchAutoPoliza?: () => void;
  isBatchAutoPolizaPending?: boolean;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  isRegimen605?: boolean;
}

export function useFormularioDescargaSat({
  tipoSolicitud,
  setTipoSolicitud,
  fechaInicial,
  setFechaInicial,
  fechaFinal,
  setFechaFinal,
  modoEjecucion,
  setModoEjecucion,
  soapDownloadMutation,
  hasCredentials,
  satRequests,
  isDemoCompany,
  onVerifyPending,
  isVerifyingPending,
  currentYear = getCurrentFiscalPeriod().year,
  currentPeriod = getCurrentFiscalPeriod().period,
  pendingCfdisCount,
  batchGroupingMode,
  onBatchAutoPoliza,
  isBatchAutoPolizaPending,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  isRegimen605 = false
}: SatSoapDownloadCardProps) {
  const [dismissedErrorId, setDismissedErrorId] = useState<string | null>(null);
  const todayStr = useMemo(() => getTodayLocalIso(), []);
  const isDateRangeInvalid = !fechaInicial || !fechaFinal || fechaInicial > fechaFinal;

  const {
    periodDownloadedCount,
    latestCompleted,
    totalDownloaded,
    pendingRequests,
    activePendingInPeriod,
    existingCompletedInPeriod,
    relevantError
  } = summarizeSatRequestsForRange({
    satRequests,
    fechaInicial,
    fechaFinal,
    tipoSolicitud,
    modoEjecucion,
    dismissedErrorId
  });

  const downloadDisabledReason = getSatDownloadDisabledReason({
    isReadOnlyClient,
    hasCredentials,
    activePendingId: activePendingInPeriod?.idSolicitudSat,
    isDateRangeInvalid,
    isPending: soapDownloadMutation.isPending
  });

  const downloadIcon = activePendingInPeriod ? (
    <Clock className="w-4 h-4" aria-hidden="true" />
  ) : tipoSolicitud === 'EMITIDOS' ? (
    <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
  ) : tipoSolicitud === 'RECIBIDOS' ? (
    <ArrowDownLeft className="w-4 h-4" aria-hidden="true" />
  ) : (
    <CloudDownload className="w-4 h-4" aria-hidden="true" />
  );

  const downloadLabel = getSatDownloadButtonLabel({
    isPending: soapDownloadMutation.isPending,
    hasCredentials,
    activePendingId: activePendingInPeriod?.idSolicitudSat,
    tipoSolicitud,
    isRegimen605
  });

  return {
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial, fechaFinal, setFechaFinal,
    modoEjecucion, setModoEjecucion, soapDownloadMutation, hasCredentials, satRequests,
    isDemoCompany, onVerifyPending, isVerifyingPending, currentYear, currentPeriod,
    pendingCfdisCount, batchGroupingMode, onBatchAutoPoliza, isBatchAutoPolizaPending,
    isPeriodLocked, isReadOnlyClient, isRegimen605, setDismissedErrorId, todayStr, isDateRangeInvalid,
    periodDownloadedCount, latestCompleted, totalDownloaded, pendingRequests,
    activePendingInPeriod, existingCompletedInPeriod, relevantError, downloadDisabledReason,
    downloadIcon, downloadLabel
  };
}

export function SatSoapDownloadCard(props: SatSoapDownloadCardProps) {
  const estado = useFormularioDescargaSat(props);
  return <FormularioDescargaSatContenido {...estado} />;
}
