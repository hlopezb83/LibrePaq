import type { ToastContextType } from '../../context/ToastContext';
import type { BatchPartialAlertData } from './CfdiAlertsBanners';
import { formatCfdiBatchError } from '../../lib/services/cfdi-display.helpers';
import type { BatchUploadAccumulatedResult } from './cfdiXmlUploadHelpers';

export function buildBatchXmlUploadFeedback(
  res: BatchUploadAccumulatedResult,
  processedCount: number,
  toast: Pick<ToastContextType, 'success' | 'warning' | 'error'>
): BatchPartialAlertData | null {
  const items: BatchPartialAlertData['items'] = res.rejectedErrors.map((errMsg, idx) => ({
    id: `xml-rej-${idx + 1}`,
    error: formatCfdiBatchError(errMsg)
  }));

  const hasForeignMsg = items.some((it) => /rfc ajeno/i.test(it.error));
  if (res.rejectedForeign > 0 && !hasForeignMsg) {
    items.push({
      id: 'xml-foreign',
      error: `${res.rejectedForeign} archivo(s) XML rechazados por RFC ajeno a la empresa.`
    });
  }
  if (res.skippedLocked > 0) {
    items.push({
      id: 'xml-locked',
      error: `${res.skippedLocked} archivo(s) XML omitidos por pertenecer a un periodo contable bloqueado ante el SAT.`
    });
  }

  const rejectionCount = Math.max(res.rejectedErrors.length, res.rejectedForeign);
  const hasIncidents = items.length > 0 || rejectionCount > 0;

  if (res.uploadedCount === 0 && processedCount > 0) {
    if (rejectionCount > 0 || res.skippedLocked > 0) {
      const firstMotivo = items[0]?.error ? ` ${items[0].error}` : '';
      toast.error(
        `No se importó ningún XML (${rejectionCount + res.skippedLocked} rechazado(s)/omitido(s)).${firstMotivo}`
      );
    } else {
      toast.warning(
        `No se importó ningún XML nuevo${res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicados omitidos)` : ''}.`
      );
    }
    if (items.length === 0) return null;
    return {
      title: `Carga masiva XML rechazada: 0 importado(s) y ${items.length} incidencia(s)`,
      summary: items[0]?.error || 'Ningún archivo XML pudo importarse al ADD.',
      items
    };
  }

  if (hasIncidents) {
    toast.warning(
      `Carga parcial XML: ${res.uploadedCount} importado(s) y ${items.length} rechazado(s)/omitido(s).`
    );
    return {
      title: `Carga masiva XML parcial: ${res.uploadedCount} importado(s) y ${items.length} rechazo(s)/omisión(es)`,
      summary: items[0]?.error || 'Algunos archivos XML fueron rechazados durante la carga masiva.',
      items
    };
  }

  toast.success(
    `Se importaron ${res.uploadedCount} archivos XML al ADD${
      res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicados omitidos)` : ''
    }.`
  );
  return null;
}
