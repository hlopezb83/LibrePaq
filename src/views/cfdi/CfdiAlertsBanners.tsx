import { useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { Button, InlineConfirm } from '../../components/ui';
import { AvisosCfdi } from './AvisosCfdi';
import { c157 } from '../../components/ui/cls';

interface SatBatchAlertData {
  cancelledWithPolizaCount: number;
  checkedCount: number;
  alerts: Array<{ cfdiId: string; uuid: string }>;
}

export interface BatchPartialAlertData {
  title: string;
  summary: string;
  items: Array<{ id: string; uuid?: string; error: string }>;
}

interface CfdiAlertsBannersProps {
  isReadOnlyClient: boolean;
  isPeriodLocked: boolean;
  currentPeriod: number;
  currentYear: number;
  satBatchAlert: SatBatchAlertData | null;
  cancelledWithPolizaCount?: number;
  isReversingCancelled?: boolean;
  onReverseCancelledPoliza?: () => void;
  onDismissCancelledAlert?: () => void;
  onLocateCancelled: (alert: SatBatchAlertData) => void;
  onDismissSatBatchAlert: () => void;
  batchPartialAlert: BatchPartialAlertData | null;
  onDismissBatchPartialAlert: () => void;
  invalidExchangeRateCount?: number;
  onLocateInvalidExchangeRate?: () => void;
}

export function useAvisosCfdi({
  isReadOnlyClient,
  isPeriodLocked,
  currentPeriod,
  currentYear,
  satBatchAlert,
  cancelledWithPolizaCount = 0,
  isReversingCancelled = false,
  onReverseCancelledPoliza,
  onDismissCancelledAlert,
  onLocateCancelled,
  onDismissSatBatchAlert,
  batchPartialAlert,
  onDismissBatchPartialAlert,
  invalidExchangeRateCount = 0,
  onLocateInvalidExchangeRate
}: CfdiAlertsBannersProps) {
  const [confirmReverse, setConfirmReverse] = useState(false);

  useEffect(() => {
    if (!isReversingCancelled) {
      setConfirmReverse(false);
    }
  }, [cancelledWithPolizaCount, satBatchAlert, isReversingCancelled]);

  const periodTag = `P${String(currentPeriod).padStart(2, '0')}`;
  const reverseBlockedTitle = isReadOnlyClient
    ? 'Modo solo lectura: no puedes generar pólizas inversas'
    : isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : `Generar Póliza Inversa (Reversión) en ${periodTag}/${currentYear} para los CFDIs cancelados`;

  const renderReverseAction = (variant: 'secondary' | 'danger') => {
    if (!onReverseCancelledPoliza) return null;
    if (confirmReverse) {
      return (
        <InlineConfirm
          tone="warning"
          busy={isReversingCancelled}
          confirmLabel={
            isReversingCancelled ? 'Revirtiendo...' : `Confirmar reverso en ${periodTag}`
          }
          cancelLabel="No"
          ariaLabel={`Confirmar reversión de pólizas en ${periodTag}`}
          onConfirm={() => {
            onReverseCancelledPoliza();
          }}
          onCancel={() => setConfirmReverse(false)}
        />
      );
    }
    return (
      <Button
        variant={variant}
        size="sm"
        loading={isReversingCancelled}
        disabled={isReadOnlyClient || isPeriodLocked || isReversingCancelled}
        onClick={() => setConfirmReverse(true)}
        title={reverseBlockedTitle}
        leftIcon={
          isReversingCancelled ? (
            <Loader2 className={c157} aria-hidden="true" />
          ) : (
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          )
        }
      >
        {isReversingCancelled ? 'Revirtiendo...' : 'Revertir Póliza'}
      </Button>
    );
  };

  return {
    satBatchAlert, cancelledWithPolizaCount, onReverseCancelledPoliza,
    onDismissCancelledAlert, onLocateCancelled, onDismissSatBatchAlert, batchPartialAlert,
    onDismissBatchPartialAlert, invalidExchangeRateCount, onLocateInvalidExchangeRate,
    renderReverseAction
  };
}

export function CfdiAlertsBanners(props: CfdiAlertsBannersProps) {
  const estado = useAvisosCfdi(props);
  return <AvisosCfdi {...estado} />;
}
