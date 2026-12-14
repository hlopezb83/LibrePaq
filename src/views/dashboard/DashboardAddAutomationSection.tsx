import type { CfdiDocument } from '../../shared/types';
import { ContabilizacionGuiada } from './ContabilizacionGuiada';

export interface DashboardAddAutomationSectionProps {
  pendingCfdis: CfdiDocument[];
  cfdisPendientesContabilizar?: number;
  isBatchPending: boolean;
  onBatchAutoPoliza: (ids: string[]) => void;
  isSinglePending: boolean;
  pendingCfdiId?: string | null;
  onSingleAutoPoliza: (id: string) => void;
  isPeriodLocked?: boolean;
  isReadOnly?: boolean;
  cfdisTotalesPeriodo?: number;
}

export function useComprobantesPendientes({
  pendingCfdis,
  cfdisPendientesContabilizar,
  isBatchPending,
  onBatchAutoPoliza,
  isSinglePending,
  pendingCfdiId = null,
  onSingleAutoPoliza,
  isPeriodLocked = false,
  isReadOnly = false,
  cfdisTotalesPeriodo
}: DashboardAddAutomationSectionProps) {
  const totalPending = cfdisPendientesContabilizar ?? pendingCfdis.length;
  const isTruncated = totalPending > pendingCfdis.length && pendingCfdis.length > 0;
  const isWriteSuppressed = isPeriodLocked || isReadOnly;
  const isAnyPending = isBatchPending || isSinglePending;

  return {
    pendingCfdis, isBatchPending, onBatchAutoPoliza, isSinglePending, pendingCfdiId,
    onSingleAutoPoliza, cfdisTotalesPeriodo, totalPending, isTruncated, isWriteSuppressed,
    isAnyPending
  };
}

export function DashboardAddAutomationSection(props: DashboardAddAutomationSectionProps) {
  const estado = useComprobantesPendientes(props);
  return <ContabilizacionGuiada {...estado} />;
}
