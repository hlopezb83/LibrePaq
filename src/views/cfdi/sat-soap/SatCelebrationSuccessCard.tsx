import { useState } from 'react';
import { CheckCircle2, Copy, FileCheck, Receipt, Sparkles } from 'lucide-react';
import { Button, IconButton, InlineConfirm, SectionCard, StatusBadge } from '../../../components/ui';
import type { BatchPolizaGroupingMode } from '../../../shared/engine/auto-poliza-types';
import type { SatDownloadRequestRecord } from '../../../shared/types';
import { useToast } from '../../../context/ToastContext';
import { useCopyToClipboard } from '../../../hooks/useCopyToClipboard';

const GROUPING_LABELS: Record<BatchPolizaGroupingMode, string> = {
  PER_CFDI: '1 póliza por CFDI',
  BY_DAY: 'Concentrada por día',
  BY_RFC: 'Concentrada por RFC',
  BY_NOMINA: 'Concentrada nómina'
};

export interface SatCelebrationSuccessCardProps {
  latestCompleted: SatDownloadRequestRecord;
  totalDownloaded: number;
  pendingCfdisCount?: number;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onBatchAutoPoliza?: () => void;
  isBatchAutoPolizaPending?: boolean;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
}

export function SatCelebrationSuccessCard({
  latestCompleted,
  totalDownloaded,
  pendingCfdisCount,
  batchGroupingMode = 'PER_CFDI',
  onBatchAutoPoliza,
  isBatchAutoPolizaPending = false,
  isPeriodLocked = false,
  isReadOnlyClient = false
}: SatCelebrationSuccessCardProps) {
  const toast = useToast();
  const [confirmAutoPoliza, setConfirmAutoPoliza] = useState(false);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const { copy: copyFolio } = useCopyToClipboard<'folio'>({
    onSuccess: (folio) => toast.success('Folio SAT Copiado', folio)
  });

  const handleCopyFolio = () => {
    void copyFolio(latestCompleted.idSolicitudSat, 'folio');
  };

  const handleScrollToVault = () => {
    const el = document.getElementById('cfdi-table-wrapper') || document.querySelector('[role="table"]');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <SectionCard as="div" className="border-emerald-300!" bodyClassName="mt-0! space-y-3.5">
      {/* Encabezado de Éxito SAT */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h5 className="text-xs sm:text-sm font-bold text-slate-900">
                Descarga completada
              </h5>
              <StatusBadge tone="emerald" shape="tag">
                {latestCompleted.modoEjecucion === 'SANDBOX_CRYPTO' ? 'Simulación' : 'SAT'}
              </StatusBadge>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {totalDownloaded === 0
                ? 'No se descargaron comprobantes nuevos para las fechas seleccionadas.'
                : totalDownloaded === 1
                ? 'Se descargó 1 comprobante en la Bóveda.'
                : `Se descargaron ${totalDownloaded} comprobantes en la Bóveda.`}
            </p>
          </div>
        </div>

        {latestCompleted.idSolicitudSat && (
          <div className="flex items-center gap-2 self-start sm:self-center font-mono text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200">
            <span>Último folio de {latestCompleted.tipoSolicitud === 'EMITIDOS' ? 'emitidos' : 'recibidos'}</span>
            <strong
              className="text-slate-900 truncate max-w-[120px] sm:max-w-[160px]"
              title={latestCompleted.idSolicitudSat}
            >
              {latestCompleted.idSolicitudSat.slice(0, 8)}...
            </strong>
            <IconButton
              size="sm"
              variant="ghost"
              onClick={handleCopyFolio}
              title="Copiar Folio SAT"
              ariaLabel="Copiar Folio SAT al portapapeles"
              className="text-slate-600 hover:text-slate-900"
              icon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}
            />
          </div>
        )}
      </div>

      {pendingCfdisCount !== undefined && pendingCfdisCount > 0 && (
        <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <FileCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>Facturas pendientes de contabilizar</span>
              </div>
              <p className="text-[11px] text-slate-600">
                Tienes <strong className="text-slate-900 font-semibold">
                  {pendingCfdisCount === 1 ? '1 factura' : `${pendingCfdisCount} facturas`}
                </strong> sin póliza en el periodo contable activo.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onBatchAutoPoliza &&
                (confirmAutoPoliza && !isWriteBlocked ? (
                  <InlineConfirm
                    tone="primary"
                    busy={isBatchAutoPolizaPending}
                    message={`¿Contabilizar ${pendingCfdisCount} CFDI(s) (${GROUPING_LABELS[batchGroupingMode]})?`}
                    confirmLabel={isBatchAutoPolizaPending ? 'Generando...' : 'Confirmar'}
                    cancelLabel="Cancelar"
                    ariaLabel="Confirmar generación masiva de auto-pólizas"
                    onConfirm={() => {
                      setConfirmAutoPoliza(false);
                      onBatchAutoPoliza();
                    }}
                    onCancel={() => setConfirmAutoPoliza(false)}
                  />
                ) : (
                  <Button
                    variant="primary"
                    size="md"
                    loading={isBatchAutoPolizaPending}
                    disabled={isBatchAutoPolizaPending || isWriteBlocked}
                    title={
                      isReadOnlyClient
                        ? 'Modo solo lectura'
                        : isPeriodLocked
                        ? 'Periodo bloqueado ante el SAT'
                        : undefined
                    }
                    onClick={() => setConfirmAutoPoliza(true)}
                    leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {isBatchAutoPolizaPending
                      ? 'Generando pólizas...'
                      : isReadOnlyClient
                      ? 'Solo Lectura'
                      : isPeriodLocked
                      ? 'Periodo Bloqueado'
                      : `Generar ${pendingCfdisCount} Auto-Pólizas`}
                  </Button>
                ))}

              <Button
                variant="secondary"
                size="md"
                onClick={handleScrollToVault}
                leftIcon={<Receipt className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
              >
                Ver Facturas
              </Button>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
