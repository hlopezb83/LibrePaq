import type { ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { CfdiDocument } from '../../shared/types';
export { type UploadBatchProgress, formatBatchUploadSummary, type BatchUploadXmlResponse, type BatchUploadAccumulatedResult, uploadXmlsInSequentialBatches, deleteCfdisInBatches } from './cfdiProcesarLotes';
export { buildContabilizarPreviewMovements, resolveDefaultAccountsForCfdi } from './cfdiCuentasSugeridas';

function formatFileNamesSummary(names: string[]): string {
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} y ${names.length - 3} más`;
}

interface XmlUploadToastSink {
  error: (title: string, message?: string) => unknown;
  warning?: (title: string, message?: string) => unknown;
  info?: (title: string, message?: string) => unknown;
}

/** Extracts valid XML payloads from dropped/selected XML or ZIP files within safety bounds (no 250 cap). */
export async function extractXmlStringsFromFiles(
  fileList: FileList | File[],
  toast: XmlUploadToastSink
): Promise<string[]> {
  const rawFiles = Array.from(fileList);
  const xmlList: string[] = [];
  const MAX_ZIP_XML_ENTRIES = 2500;
  const oversizedXmls: string[] = [];
  const oversizedZips: string[] = [];
  const truncatedZips: string[] = [];
  const unreadableZips: string[] = [];

  for (const file of rawFiles) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xml') || file.type.includes('xml')) {
      if (file.size <= SAFETY_BOUNDS.MAX_XML_BYTES) {
        xmlList.push(await file.text());
      } else {
        oversizedXmls.push(file.name);
      }
    } else if (lower.endsWith('.zip') || file.type.includes('zip')) {
      try {
        if (file.size > SAFETY_BOUNDS.MAX_ZIP_UNCOMPRESSED_BYTES) {
          oversizedZips.push(file.name);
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
        if (truncated) truncatedZips.push(file.name);
      } catch {
        unreadableZips.push(file.name);
      }
    }
  }

  const issues: string[] = [];
  if (oversizedXmls.length > 0) {
    issues.push(`${oversizedXmls.length} XML excede el límite de 5 MB (${formatFileNamesSummary(oversizedXmls)})`);
  }
  if (oversizedZips.length > 0) {
    issues.push(`${oversizedZips.length} ZIP excede el límite de 50 MB (${formatFileNamesSummary(oversizedZips)})`);
  }
  if (truncatedZips.length > 0) {
    issues.push(`${truncatedZips.length} ZIP truncado por límites de seguridad (${formatFileNamesSummary(truncatedZips)})`);
  }
  if (unreadableZips.length > 0) {
    issues.push(`${unreadableZips.length} ZIP ilegible (${formatFileNamesSummary(unreadableZips)})`);
  }
  if (issues.length > 0) {
    (toast.warning ?? toast.info ?? toast.error)('Algunos archivos se omitieron', `${issues.join('. ')}.`);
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
    toast?.error('Error al descargar XML', toFriendlyErrorMessage(err, 'No se pudo descargar el archivo XML.'));
  }
}

/** Computes next selected ID set supporting Shift+Click range selection. */
export function computeNextCfdiSelection(
  prev: Set<string>,
  filteredCfdis: readonly CfdiDocument[],
  id: string,
  lastSelectedId: string | null,
  shiftKey: boolean,
  orderedIds?: readonly string[]
): Set<string> {
  const next = new Set(prev);
  const shouldSelect = !prev.has(id);
  if (shiftKey && lastSelectedId) {
    const startIdx = orderedIds?.indexOf(lastSelectedId) ?? filteredCfdis.findIndex((c) => c.id === lastSelectedId);
    const endIdx = orderedIds?.indexOf(id) ?? filteredCfdis.findIndex((c) => c.id === id);
    if (startIdx !== -1 && endIdx !== -1) {
      const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      for (let i = from; i <= to; i++) {
        const key = orderedIds ? orderedIds[i] : filteredCfdis[i]?.id;
        if (!key) continue;
        if (shouldSelect) next.add(key);
        else next.delete(key);
      }
      return next;
    }
  }
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
