import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { invalidateCfdiRelatedQueries } from '../../lib/cfdi-invalidation-scopes';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { CfdiDocument } from '../../shared/types';
import type { BatchPartialAlertData } from './CfdiAlertsBanners';
import { buildBatchXmlUploadFeedback } from './cfdiXmlBatchFeedback';
import {
  extractXmlStringsFromFiles,
  uploadXmlsInSequentialBatches,
  type UploadBatchProgress
} from './cfdiXmlUploadHelpers';
import { exportCfdisCsv } from './exportCfdisCsv';
import { exportCfdisZip } from './exportCfdisZip';
import { useBeforeUnloadGuard } from './useCfdiSelection';

export function useCfdiUploadAndExport(params: {
  activeCompanyId: string;
  companyRfc?: string;
  currentYear: number;
  currentPeriod: number;
  isReadOnlyClient: boolean;
  filteredCfdis: CfdiDocument[];
  selectedCfdiIds: Set<string>;
  uploadSingleXml: (payload: { companyId: string; xmlRaw: string }) => Promise<unknown>;
}) {
  const {
    activeCompanyId,
    companyRfc,
    currentYear,
    currentPeriod,
    isReadOnlyClient,
    filteredCfdis,
    selectedCfdiIds,
    uploadSingleXml
  } = params;
  const queryClient = useQueryClient();
  const toast = useToast();
  const uploadLock = useSubmitLock();

  const [isDragging, setIsDragging] = useState(false);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [uploadBatchProgress, setUploadBatchProgress] = useState<UploadBatchProgress | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [uploadPartialAlert, setUploadPartialAlert] = useState<BatchPartialAlertData | null>(null);

  useEffect(() => {
    setUploadPartialAlert(null);
  }, [activeCompanyId]);

  useBeforeUnloadGuard(isUploadingFiles);

  const processXmlFiles = async (fileList: FileList | File[]) => {
    if (isReadOnlyClient) return;
    await uploadLock.runLocked(async () => {
      setIsUploadingFiles(true);
      let ranBatch = false;
      try {
        const boundedXmls = await extractXmlStringsFromFiles(fileList, toast);
        if (boundedXmls.length === 0) {
          toast.warning('No se encontraron archivos XML válidos.');
          return;
        }
        if (boundedXmls.length === 1 && boundedXmls[0]) {
          await uploadSingleXml({ companyId: activeCompanyId, xmlRaw: boundedXmls[0] });
          return;
        }
        ranBatch = true;
        setUploadPartialAlert(null);
        const res = await uploadXmlsInSequentialBatches({
          companyId: activeCompanyId,
          xmls: boundedXmls,
          toast,
          onProgress: setUploadBatchProgress
        });
        setUploadPartialAlert(buildBatchXmlUploadFeedback(res, boundedXmls.length, toast));
      } finally {
        if (ranBatch) invalidateCfdiRelatedQueries(queryClient, activeCompanyId);
        setUploadBatchProgress(null);
        setIsUploadingFiles(false);
      }
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      try {
        await processXmlFiles(e.target.files);
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el archivo XML.'));
      } finally {
        e.target.value = '';
      }
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      try {
        await processXmlFiles(e.dataTransfer.files);
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el archivo XML.'));
      }
    }
  };

  const handleExportCsv = () => {
    exportCfdisCsv(filteredCfdis, companyRfc || 'Empresa', currentYear, currentPeriod, toast);
  };

  const handleExportZipSelected = async () => {
    if (isExportingZip) return;
    const selected = filteredCfdis.filter((c) => selectedCfdiIds.has(c.id));
    const targets = selected.length > 0 ? selected : filteredCfdis;
    setIsExportingZip(true);
    try {
      await exportCfdisZip(targets, companyRfc || 'Empresa', currentYear, currentPeriod, toast);
    } catch (err: unknown) {
      toast.error('Error al exportar ZIP', toFriendlyErrorMessage(err, 'No se pudo generar el archivo ZIP de CFDIs.'));
    } finally {
      setIsExportingZip(false);
    }
  };

  return {
    isDragging,
    setIsDragging,
    isUploadingFiles,
    uploadBatchProgress,
    isExportingZip,
    uploadPartialAlert,
    setUploadPartialAlert,
    processXmlFiles,
    handleFileUpload,
    handleDrop,
    handleExportCsv,
    handleExportZipSelected
  };
}
