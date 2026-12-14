import { useEffect, useState } from 'react';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { BusinessSegment } from '../../shared/types';
import { AccionesLoteCfdi } from './AccionesLoteCfdi';

export interface CfdiBatchActionBarProps {
  selectedCfdiIds: Set<string>;
  onClearSelection: () => void;
  isBatchContabilizarPending: boolean;
  batchProgress?: { current: number; total: number } | null;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onChangeBatchGroupingMode?: (mode: BatchPolizaGroupingMode) => void;
  businessSegments?: readonly BusinessSegment[];
  batchSegmentId?: string;
  onChangeBatchSegmentId?: (segmentId: string) => void;
  onBatchContabilizarSelected: () => void;
  isVerifySatBatchPending?: boolean;
  onVerifySatBatchSelected?: () => void;
  isExportZipPending?: boolean;
  onExportZipSelected?: () => void;
  isBatchDeletePending: boolean;
  onBatchDeleteSelected: () => void;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
}

export function useAccionesLote({
  selectedCfdiIds,
  onClearSelection,
  isBatchContabilizarPending,
  batchProgress,
  batchGroupingMode = 'PER_CFDI',
  onChangeBatchGroupingMode,
  businessSegments = [],
  batchSegmentId = '',
  onChangeBatchSegmentId,
  onBatchContabilizarSelected,
  isVerifySatBatchPending = false,
  onVerifySatBatchSelected,
  isExportZipPending = false,
  onExportZipSelected,
  isBatchDeletePending,
  onBatchDeleteSelected,
  isPeriodLocked,
  isReadOnlyClient = false
}: CfdiBatchActionBarProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const isAnyBatchPending =
    isBatchContabilizarPending ||
    isVerifySatBatchPending ||
    isExportZipPending ||
    isBatchDeletePending;

  useEffect(() => {
    if (!isBatchDeletePending) {
      setConfirmDelete(false);
    }
  }, [selectedCfdiIds, isBatchDeletePending]);

  return {
    selectedCfdiIds, onClearSelection, isBatchContabilizarPending, batchProgress,
    batchGroupingMode, onChangeBatchGroupingMode, businessSegments, batchSegmentId,
    onChangeBatchSegmentId, onBatchContabilizarSelected, isVerifySatBatchPending,
    onVerifySatBatchSelected, isExportZipPending, onExportZipSelected, isBatchDeletePending,
    onBatchDeleteSelected, isPeriodLocked, isReadOnlyClient, confirmDelete, setConfirmDelete,
    isWriteBlocked, isAnyBatchPending
  };
}

export function CfdiBatchActionBar(props: CfdiBatchActionBarProps) {
  const estado = useAccionesLote(props);
  return <AccionesLoteCfdi {...estado} />;
}
