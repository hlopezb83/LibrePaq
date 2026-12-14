import type { ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { CfdiDocument } from '../../shared/types';
export { type UploadBatchProgress, formatBatchUploadSummary, type BatchUploadXmlResponse, type BatchUploadAccumulatedResult, uploadXmlsInSequentialBatches, deleteCfdisInBatches } from './cfdiProcesarLotes';
export { buildContabilizarPreviewMovements, resolveDefaultAccountsForCfdi } from './cfdiCuentasSugeridas';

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
