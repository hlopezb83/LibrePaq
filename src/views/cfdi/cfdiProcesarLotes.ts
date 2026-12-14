import type { ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { chunkArray } from '../../shared/array-utils';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { CfdiDocument } from '../../shared/types';

export interface UploadBatchProgress {
  currentBatch: number;
  totalBatches: number;
  processed: number;
  total: number;
}

/** Formatea el resumen de importación masiva de XMLs incluyendo duplicados y periodos cerrados. */
export function formatBatchUploadSummary(res: { uploadedCount: number; skippedDuplicates: number; skippedLocked?: number }): string {
  const details: string[] = [];
  if (res.skippedDuplicates > 0) details.push(`${res.skippedDuplicates} duplicados omitidos`);
  if ((res.skippedLocked ?? 0) > 0) details.push(`${res.skippedLocked} en periodo cerrado omitidos`);
  return `Se importaron ${res.uploadedCount} archivos XML al ADD${details.length > 0 ? ` (${details.join(', ')})` : ''}.`;
}

export interface BatchUploadXmlResponse {
  uploaded: CfdiDocument[]; skippedDuplicates: number;
  skippedLocked?: number; rejectedForeign?: number; rejectedErrors?: string[];
}

export interface BatchUploadAccumulatedResult {
  uploadedCount: number; uploadedCfdis: CfdiDocument[];
  skippedDuplicates: number; skippedLocked: number;
  rejectedForeign: number; rejectedErrors: string[];
}

/** Sube >250 XMLs en lotes secuenciales de 200 notificando al usuario para no truncar cargas masivas. */
export async function uploadXmlsInSequentialBatches(params: {
  companyId: string;
  xmls: string[];
  toast: Pick<ToastContextType, 'info' | 'success'>;
  onProgress: (progress: UploadBatchProgress | null) => void;
  batchUpload?: (companyId: string, xmlList: string[]) => Promise<BatchUploadXmlResponse>;
}): Promise<BatchUploadAccumulatedResult> {
  const { companyId, xmls, toast, onProgress, batchUpload } = params;
  const uploadBatch =
    batchUpload ??
    ((cId: string, list: string[]) =>
      apiClient.batchUploadCfdiXmls(cId, list));
  const isChunked = xmls.length > SAFETY_BOUNDS.MAX_BATCH_CFDI;
  const batches = isChunked ? chunkArray(xmls, 200) : [xmls];
  if (isChunked) {
    toast.info(`Se detectaron ${xmls.length} archivos XML (>250). Se procesarán en ${batches.length} lotes secuenciales de 200.`);
  }
  const uploadedCfdis: CfdiDocument[] = [];
  let skippedDuplicates = 0;
  let skippedLocked = 0;
  let rejectedForeign = 0;
  const rejectedErrors: string[] = [];
  let processed = 0;
  const reportProgress = isChunked || xmls.length >= 2;

  try {
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i]!;
      if (reportProgress) {
        onProgress({ currentBatch: i + 1, totalBatches: batches.length, processed, total: xmls.length });
      }
      const res = await uploadBatch(companyId, batch);
      uploadedCfdis.push(...res.uploaded);
      skippedDuplicates += res.skippedDuplicates;
      skippedLocked += res.skippedLocked ?? 0;
      rejectedForeign += res.rejectedForeign ?? 0;
      if (res.rejectedErrors?.length) rejectedErrors.push(...res.rejectedErrors);
      processed += batch.length;
      if (reportProgress) {
        onProgress({ currentBatch: i + 1, totalBatches: batches.length, processed, total: xmls.length });
      }
    }
    if (skippedLocked > 0) toast.info(`Se omitieron ${skippedLocked} XML por pertenecer a periodos cerrados ante el SAT.`);
    return {
      uploadedCount: uploadedCfdis.length, uploadedCfdis,
      skippedDuplicates, skippedLocked, rejectedForeign, rejectedErrors
    };
  } finally {
    if (reportProgress) onProgress(null);
  }
}

export async function eliminarCfdiConfirmado(id: string, client: Pick<typeof apiClient, 'deleteCfdi'>) {
  const receipt = await client.deleteCfdi(id);
  if (receipt?.deleted !== true) throw new Error('El servidor no confirmó la eliminación del CFDI.');
}

/** Elimina CFDIs en lotes de 10 usando Promise.allSettled para tolerar fallos parciales. */
export async function deleteCfdisInBatches(ids: string[], client: Pick<typeof apiClient,'deleteCfdi'> = apiClient): Promise<{
  deletedCount: number;
  failures: Array<{ id: string; error: string }>;
}> {
  let deletedCount = 0;
  const failures: Array<{ id: string; error: string }> = [];
  const batches = chunkArray(ids, 10);
  for (const batch of batches) {
    const results = await Promise.allSettled(batch.map((id) => eliminarCfdiConfirmado(id, client)));
    results.forEach((result, idx) => {
      const cfdiId = batch[idx] || '';
      if (result.status === 'fulfilled') {
        deletedCount += 1;
      } else {
        const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
        failures.push({ id: cfdiId, error: msg });
      }
    });
  }
  return { deletedCount, failures };
}
