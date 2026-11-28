import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  CloudDownload,
  FlaskConical,
  Lightbulb,
  Radio
} from 'lucide-react';
import { AlertBanner, Button, FormField, Input, RadioCard, SectionCard, SegmentedControl } from '../../../components/ui';
import type { BatchPolizaGroupingMode } from '../../../shared/engine/auto-poliza-types';
import type { SatDownloadRequestRecord } from '../../../shared/types';
import { getCurrentFiscalPeriod, getTodayLocalIso } from '../../../shared/date-utils';
import { SatDatePresetBar } from './SatDatePresetBar';
import { SatCelebrationSuccessCard } from './SatCelebrationSuccessCard';
import { SatRequestsHistoryCard } from './SatRequestsHistoryCard';
import { SatPendingStatusBanner } from './SatPendingStatusBanner';
import { SatSoapErrorBanner } from './SatSoapErrorBanner';
import { getSatDownloadDisabledReason } from './satErrorTranslator';
import { SAT_TIPO_SOLICITUD_OPTS, summarizeSatRequestsForRange } from './satSoapHelpers';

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
}

export function SatSoapDownloadCard({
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
  isReadOnlyClient = false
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

  const downloadLabel = soapDownloadMutation.isPending
    ? 'Descargando del SAT...'
    : !hasCredentials
    ? 'Conecta tu e.firma primero'
    : activePendingInPeriod
    ? `Solicitud en proceso (${activePendingInPeriod.idSolicitudSat.slice(0, 8)}...)`
    : tipoSolicitud === 'AMBOS'
    ? 'Descargar Emitidas y Recibidas'
    : tipoSolicitud === 'EMITIDOS'
    ? 'Descargar Emitidas (Ingresos)'
    : 'Descargar Recibidas (Gastos)';

  return (
    <SectionCard
      as="div"
      bodyClassName="mt-0! space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Descarga de Facturas del Periodo desde el SAT
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            Elige los comprobantes a sincronizar con tu e.firma directamente a la Bóveda ADD.
          </p>
        </div>

        {isDemoCompany && (
          <SegmentedControl
            ariaLabel="Modo de ejecución SAT"
            value={modoEjecucion}
            onChange={setModoEjecucion}
            options={[
              {
                id: 'SAT_LIVE',
                label: 'SAT Real',
                icon: <Radio className="w-3 h-3" aria-hidden="true" />
              },
              {
                id: 'SANDBOX_CRYPTO',
                label: 'Simulador Demo',
                icon: <FlaskConical className="w-3 h-3" aria-hidden="true" />
              }
            ]}
            className="shrink-0"
          />
        )}
      </div>

      {/* Selector Contable de Tipo de Comprobantes */}
      <div className="space-y-1.5">
        <p id="sat-tipo-solicitud-label" className="block text-xs font-bold text-slate-800">
          1. ¿Qué tipo de comprobantes deseas descargar?
        </p>
        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          role="radiogroup"
          aria-labelledby="sat-tipo-solicitud-label"
        >
          {SAT_TIPO_SOLICITUD_OPTS.map((opt) => {
            const Icon = opt.icon;
            return (
              <RadioCard
                key={opt.id}
                name="sat-tipo-solicitud"
                value={opt.id}
                checked={tipoSolicitud === opt.id}
                onChange={(val) => setTipoSolicitud(val as 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS')}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 shrink-0 ${opt.iconColor}`} aria-hidden="true" />
                    <span>{opt.label}</span>
                  </span>
                }
                description={opt.desc}
              />
            );
          })}
        </div>
      </div>

      {/* Selector de Rango de Fechas con Atajos Rápidos */}
      <div className="space-y-3" role="group" aria-labelledby="sat-rango-fechas-label">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p id="sat-rango-fechas-label" className="block text-xs font-bold text-slate-800">
            2. Rango de Fechas a Consultar en el SAT
          </p>
        </div>

        <SatDatePresetBar
          fechaInicial={fechaInicial}
          fechaFinal={fechaFinal}
          currentYear={currentYear}
          currentPeriod={currentPeriod}
          onSelectRange={(start, end) => {
            setFechaInicial(start);
            setFechaFinal(end);
          }}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <FormField label="Fecha Inicial (Desde)" htmlFor="soap-inicio">
            <Input
              id="soap-inicio"
              type="date"
              max={todayStr}
              value={fechaInicial}
              onChange={(e) => setFechaInicial(e.target.value > todayStr ? todayStr : e.target.value)}
              className="font-mono"
            />
          </FormField>
          <FormField label="Fecha Final (Hasta)" htmlFor="soap-fin">
            <Input
              id="soap-fin"
              type="date"
              max={todayStr}
              value={fechaFinal}
              onChange={(e) => setFechaFinal(e.target.value > todayStr ? todayStr : e.target.value)}
              className="font-mono"
            />
          </FormField>
        </div>
        {isDateRangeInvalid && (
          <AlertBanner tone="danger">
            {!fechaInicial || !fechaFinal
              ? 'Selecciona tanto la fecha inicial como la fecha final.'
              : `La fecha inicial (${fechaInicial}) no puede ser posterior a la fecha final (${fechaFinal}).`}
          </AlertBanner>
        )}
      </div>

      {/* Botón Principal de Descarga y Prevención 5002 */}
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
          />
        )}

        {(!isDemoCompany || modoEjecucion === 'SAT_LIVE') && pendingRequests.length === 0 && relevantError && (
          <SatSoapErrorBanner
            relevantError={relevantError}
            onDismiss={() => setDismissedErrorId(relevantError.id)}
          />
        )}

        <SatRequestsHistoryCard
          satRequests={satRequests}
          onVerifyPending={onVerifyPending}
          isVerifyingPending={isVerifyingPending}
          isReadOnlyClient={isReadOnlyClient}
        />
      </div>
    </SectionCard>
  );
}
