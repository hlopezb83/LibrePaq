import type { ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import {
  buildAutoPolizaPlan,
  inferExpenseAccountForCfdi,
  resolveFiscalAccount
} from '../../shared/accounting-engine';
import { chunkArray } from '../../shared/array-utils';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountWithBalance, CfdiDocument } from '../../shared/types';
import { isCashOrBankAccountCode, sanitizeCounterAccountCode } from './cfdiContabilizarOptions';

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
      apiClient.batchUploadCfdiXmls(cId, list) as Promise<BatchUploadXmlResponse>);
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

/** Elimina CFDIs en lotes de 10 usando Promise.allSettled para tolerar fallos parciales. */
export async function deleteCfdisInBatches(ids: string[]): Promise<{
  deletedCount: number;
  failures: Array<{ id: string; error: string }>;
}> {
  let deletedCount = 0;
  const failures: Array<{ id: string; error: string }> = [];
  const batches = chunkArray(ids, 10);
  for (const batch of batches) {
    const results = await Promise.allSettled(batch.map((id) => apiClient.deleteCfdi(id)));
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

/** Extracts valid XML payloads from dropped/selected XML or ZIP files within safety bounds (no 250 cap). */
export async function extractXmlStringsFromFiles(
  fileList: FileList | File[],
  toast: Pick<ToastContextType, 'error'> & Partial<Pick<ToastContextType, 'warning' | 'info'>>
): Promise<string[]> {
  const rawFiles = Array.from(fileList);
  const xmlList: string[] = [];
  const MAX_ZIP_XML_ENTRIES = 2500;

  for (const file of rawFiles) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xml') || file.type.includes('xml')) {
      if (file.size <= SAFETY_BOUNDS.MAX_XML_BYTES) {
        xmlList.push(await file.text());
      } else {
        toast.error(`El XML ${file.name} excede el límite de 5MB.`);
      }
    } else if (lower.endsWith('.zip') || file.type.includes('zip')) {
      try {
        if (file.size > SAFETY_BOUNDS.MAX_ZIP_UNCOMPRESSED_BYTES) {
          toast.error(`El archivo ZIP ${file.name} excede el límite de 50MB.`);
          continue;
        }
        const buffer = new Uint8Array(await file.arrayBuffer());
        const { unzipSync, strFromU8 } = await import('fflate');
        let xmlEntryCount = 0;
        let totalUncompressedBytes = 0;
        let truncated = false;
        const unzipped = unzipSync(buffer, {
          filter(fileInfo) {
            if (!fileInfo.name.toLowerCase().endsWith('.xml')) return false;
            const entrySize =
              Number.isFinite(fileInfo.originalSize) && fileInfo.originalSize > 0 ? fileInfo.originalSize : 0;
            if (
              entrySize > SAFETY_BOUNDS.MAX_XML_BYTES ||
              xmlEntryCount >= MAX_ZIP_XML_ENTRIES ||
              totalUncompressedBytes + entrySize > SAFETY_BOUNDS.MAX_ZIP_UNCOMPRESSED_BYTES
            ) {
              truncated = true;
              return false;
            }
            xmlEntryCount += 1;
            totalUncompressedBytes += entrySize;
            return true;
          }
        });
        for (const [name, content] of Object.entries(unzipped)) {
          if (name.toLowerCase().endsWith('.xml')) xmlList.push(strFromU8(content));
        }
        if (truncated) {
          (toast.warning ?? toast.info ?? toast.error)(
            `El ZIP ${file.name} fue truncado por límites de seguridad (máx. 2,500 XML, 5MB por XML y 50MB descomprimidos).`
          );
        }
      } catch {
        toast.error(`No fue posible leer el archivo ZIP: ${file.name}`);
      }
    }
  }

  return xmlList;
}

/** Triggers browser download of a CFDI XML file, fetching xmlRaw from vault when omitted. */
export async function downloadCfdiXmlFile(
  cfdi: Pick<CfdiDocument, 'id' | 'xmlRaw' | 'serie' | 'folio' | 'uuid'>,
  toast?: Pick<ToastContextType, 'error'>
): Promise<void> {
  try {
    const rawXml = cfdi.xmlRaw || (await apiClient.getCfdiXml(cfdi.id));
    if (!rawXml) {
      toast?.error('El archivo XML no está disponible en la bóveda SAT.');
      return;
    }
    downloadBlobFile(
      `CFDI_${cfdi.serie}_${cfdi.folio}_${cfdi.uuid.slice(0, 8)}.xml`,
      rawXml,
      'application/xml;charset=utf-8'
    );
  } catch (err: unknown) {
    toast?.error(`Error al descargar XML: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Computes next selected ID set supporting Shift+Click range selection. */
export function computeNextCfdiSelection(
  prev: Set<string>,
  filteredCfdis: readonly CfdiDocument[],
  id: string,
  lastSelectedId: string | null,
  shiftKey: boolean
): Set<string> {
  const next = new Set(prev);
  const shouldSelect = !prev.has(id);
  if (shiftKey && lastSelectedId) {
    const startIdx = filteredCfdis.findIndex((c) => c.id === lastSelectedId);
    const endIdx = filteredCfdis.findIndex((c) => c.id === id);
    if (startIdx !== -1 && endIdx !== -1) {
      const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      for (let i = from; i <= to; i++) {
        const doc = filteredCfdis[i];
        if (!doc) continue;
        if (shouldSelect) next.add(doc.id);
        else next.delete(doc.id);
      }
      return next;
    }
  }
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Builds preview poliza movements for the contabilizar modal. */
export function buildContabilizarPreviewMovements(
  cfdi: CfdiDocument | null,
  affectableAccounts: AccountWithBalance[],
  operationAccountCode: string,
  counterAccountCode: string
) {
  if (!cfdi || affectableAccounts.length === 0) return [];
  try {
    const plan = buildAutoPolizaPlan(cfdi, affectableAccounts, {
      operationAccountCode: operationAccountCode || undefined,
      counterAccountCode: counterAccountCode || undefined
    });
    return plan.movements.map((m) => ({
      code: m.accountCode,
      name: m.accountName,
      concepto: m.concepto,
      cargo: m.cargo,
      abono: m.abono
    }));
  } catch {
    return [];
  }
}

const TAX_OR_ADJUST_PREFIXES = ['113-', '118-', '119-', '208-', '209-', '211-', '213-', '216-', '701-', '702-', '801-'];

function findMovementByPrefixes(
  movements: ReadonlyArray<{ accountCode: string }>,
  prefixes: readonly string[]
): string | undefined {
  for (const prefix of prefixes) {
    const found = movements.find((m) => m.accountCode.startsWith(prefix));
    if (found) return found.accountCode;
  }
  return undefined;
}

/** Suggests initial operation & counter accounts when opening the contabilizar modal. */
export function resolveDefaultAccountsForCfdi(
  cfdi: CfdiDocument,
  accounts: AccountWithBalance[],
  opts?: { relatedIsPpd?: boolean }
): { operationAccountCode: string; counterAccountCode: string } {
  const base = resolveDefaultAccountsRaw(cfdi, accounts);
  if (!base.counterAccountCode || sanitizeCounterAccountCode(cfdi, opts?.relatedIsPpd, base.counterAccountCode)) return base;
  const kind = cfdi.direction === 'EMITIDO' ? 'CLIENTES_NACIONALES' : 'PROVEEDORES_NACIONALES';
  try {
    const code = resolveFiscalAccount(accounts, kind).code;
    return { ...base, counterAccountCode: isCashOrBankAccountCode(code) ? '' : code };
  } catch {
    return { ...base, counterAccountCode: '' };
  }
}

function resolveDefaultAccountsRaw(
  cfdi: CfdiDocument,
  accounts: AccountWithBalance[]
): { operationAccountCode: string; counterAccountCode: string } {
  if (accounts.length === 0) {
    return { operationAccountCode: '', counterAccountCode: '' };
  }
  try {
    const plan = buildAutoPolizaPlan(cfdi, accounts);
    const nonTaxMovements = plan.movements.filter(
      (m) => !TAX_OR_ADJUST_PREFIXES.some((p) => m.accountCode.startsWith(p))
    );
    const esEmitido = cfdi.direction === 'EMITIDO';
    const esPue = cfdi.metodoPago === 'PUE';
    const pickAcc = (prefixes: readonly string[], fallbackRole: Parameters<typeof resolveFiscalAccount>[1]) =>
      findMovementByPrefixes(nonTaxMovements, prefixes) ?? resolveFiscalAccount(accounts, fallbackRole).code;

    if (cfdi.tipoComprobante === 'P') {
      return {
        operationAccountCode: pickAcc(esEmitido ? ['105-'] : ['201-'], esEmitido ? 'CLIENTES_NACIONALES' : 'PROVEEDORES_NACIONALES'),
        counterAccountCode: pickAcc(['102-', '101-'], 'BANCO_PRINCIPAL')
      };
    }
    if (cfdi.tipoComprobante === 'N') {
      return {
        operationAccountCode: pickAcc(['601-', '501-'], 'SUELDOS_Y_SALARIOS'),
        counterAccountCode: pickAcc(['102-', '101-', '107-'], 'BANCO_SECUNDARIO')
      };
    }
    if (cfdi.tipoComprobante === 'E') {
      if (esEmitido) {
        return {
          operationAccountCode: pickAcc(['402-', '401-'], 'DEVOLUCIONES_DESCUENTOS'),
          counterAccountCode: pickAcc(['105-', '102-', '101-'], 'CLIENTES_NACIONALES')
        };
      }
      return {
        operationAccountCode: findMovementByPrefixes(nonTaxMovements, ['601-', '501-', '115-']) ?? inferExpenseAccountForCfdi(cfdi, accounts).code,
        counterAccountCode: pickAcc(['201-', '205-', '102-', '101-'], 'PROVEEDORES_NACIONALES')
      };
    }
    if (esEmitido) {
      return {
        operationAccountCode: pickAcc(['401-', '402-', '403-'], 'INGRESOS_TASA_16'),
        counterAccountCode: pickAcc(esPue ? ['102-', '101-'] : ['105-'], esPue ? 'BANCO_PRINCIPAL' : 'CLIENTES_NACIONALES')
      };
    }
    return {
      operationAccountCode: findMovementByPrefixes(nonTaxMovements, ['601-', '501-', '15', '115-']) ?? inferExpenseAccountForCfdi(cfdi, accounts).code,
      counterAccountCode: pickAcc(esPue ? ['102-', '101-'] : ['201-', '205-'], esPue ? 'BANCO_PRINCIPAL' : 'PROVEEDORES_NACIONALES')
    };
  } catch {
    return { operationAccountCode: '', counterAccountCode: '' };
  }
}
