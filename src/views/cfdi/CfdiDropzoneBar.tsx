import React, { useEffect, useState } from 'react';
import { type TabBarItem } from '../../components/ui';
import type { CfdiTabFilter } from '../../lib/services/cfdi-filter';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { Company } from '../../shared/types';
import { CargaCfdiContenido } from './CargaCfdiContenido';

export interface CfdiDropzoneBarProps {
  isDragging: boolean;
  setIsDragging: (val: boolean) => void;
  isUploadingFiles?: boolean;
  uploadBatchProgress?: {
    currentBatch: number;
    totalBatches: number;
    processed: number;
    total: number;
  } | null;
  handleDrop: (e: React.DragEvent<HTMLDivElement>) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  pendingCfdisCount: number;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  isBatchContabilizarPending: boolean;
  batchProgress?: { current: number; total: number } | null;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onBatchContabilizarPending: () => void;
  showSoapFielPanel: boolean;
  setShowSoapFielPanel: React.Dispatch<React.SetStateAction<boolean>>;
  onExportCsv: () => void;
  onExportZip?: () => void;
  isExportingZip?: boolean;
  hasVisibleCfdis?: boolean;
  onOpenSimulator: () => void;
  onOpenSatMetadata?: () => void;
  activeCompany?: Company | null;
  activeCompanyId: string;
  currentYear: number;
  currentPeriod: number;
  onSoapDownloadSuccess: (msg: string) => void;
  tab: CfdiTabFilter;
  setTab: (tab: CfdiTabFilter) => void;
  totalCfdisCount: number;
  emitidosCount: number;
  recibidosCount: number;
}

export function useCargaCfdi({
  isDragging,
  setIsDragging,
  isUploadingFiles = false,
  uploadBatchProgress = null,
  handleDrop,
  fileInputRef,
  handleFileUpload,
  pendingCfdisCount,
  isPeriodLocked,
  isReadOnlyClient = false,
  isBatchContabilizarPending,
  batchProgress,
  batchGroupingMode = 'PER_CFDI',
  onBatchContabilizarPending,
  showSoapFielPanel,
  setShowSoapFielPanel,
  onExportCsv,
  onExportZip,
  isExportingZip = false,
  hasVisibleCfdis = false,
  onOpenSimulator,
  onOpenSatMetadata,
  activeCompany,
  activeCompanyId,
  currentYear,
  currentPeriod,
  onSoapDownloadSuccess,
  tab,
  setTab,
  totalCfdisCount,
  emitidosCount,
  recibidosCount
}: CfdiDropzoneBarProps) {
  const [confirmBatchPoliza, setConfirmBatchPoliza] = useState(false);
  useEffect(() => {
    setConfirmBatchPoliza(false);
  }, [activeCompanyId, currentYear, currentPeriod]);
  const [isSoapDownloadPending, setIsSoapDownloadPending] = useState(false);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const uploadPct = uploadBatchProgress
    ? Math.round((uploadBatchProgress.processed / Math.max(1, uploadBatchProgress.total)) * 100)
    : 0;
  const batchPct = batchProgress
    ? Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)
    : 0;

  const tabs: ReadonlyArray<TabBarItem<CfdiTabFilter>> = [
    { id: 'ALL', label: 'Todos', count: totalCfdisCount },
    { id: 'PENDING', label: 'Por Contabilizar', count: pendingCfdisCount },
    { id: 'EMITIDO', label: 'Emitidos (Ingreso)', count: emitidosCount },
    { id: 'RECIBIDO', label: 'Recibidos (Gasto)', count: recibidosCount }
  ];

  return {
    isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress, handleDrop,
    fileInputRef, handleFileUpload, pendingCfdisCount, isPeriodLocked, isReadOnlyClient,
    isBatchContabilizarPending, batchProgress, batchGroupingMode, onBatchContabilizarPending,
    showSoapFielPanel, setShowSoapFielPanel, onExportCsv, onExportZip, isExportingZip,
    hasVisibleCfdis, onOpenSimulator, onOpenSatMetadata, activeCompany, activeCompanyId,
    currentYear, currentPeriod, onSoapDownloadSuccess, tab, setTab, confirmBatchPoliza,
    setConfirmBatchPoliza, isSoapDownloadPending, setIsSoapDownloadPending, isWriteBlocked,
    uploadPct, batchPct, tabs
  };
}

export function CfdiDropzoneBar(props: CfdiDropzoneBarProps) {
  const estado = useCargaCfdi(props);
  return <CargaCfdiContenido {...estado} />;
}
