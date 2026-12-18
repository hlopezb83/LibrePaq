import {
  extractSoapFault,
  extractSoapTagTextList,
  findFirstXmlNode,
  getXmlAttr,
  parseSoapXmlDocument
} from '../_shared/soap-xml-parser.ts';
import { computeSatRetryState } from './crypto-helpers.ts';
import { MAX_XML_FILES_PER_PACKAGE } from './package-ingest.ts';

export type SatEstadoSolicitud = 'ACEPTADA' | 'EN_PROCESO' | 'TERMINADA' | 'PARCIAL' | 'ERROR';

export interface PendingSatRequestRow {
  id: string;
  id_solicitud_sat: string;
  cfdis_descargados: number | null;
  retry_count?: number | null;
  completed_package_ids?: string[] | null;
  tipo_solicitud?: string | null;
  fecha_inicial?: string | null;
  fecha_final?: string | null;
  backoff_minutes?: number | null;
}

export interface VerificaItemResultDto {
  id: string;
  tipoSolicitud?: string | null;
  idSolicitudSat: string;
  estadoSolicitud: SatEstadoSolicitud;
  estadoSat: string;
  codigoEstadoSat: string;
  mensajeSat: string;
  numeroCfdis: number;
  totalAcumuladoCfdis: number;
  truncatedAtLimit: boolean;
  hadPartialErrors: boolean;
}

export type VerificaDescargaServiceResult =
  | { ok: true; status: 200; message: string; updatedCount?: number; results?: VerificaItemResultDto[] }
  | { ok: false; status: number; error: string; code?: string };

export type CronSweepServiceResult =
  | { ok: true; status: 200; sweptCompanies: number; summaries: Array<{ companyId: string; status: number }> }
  | { ok: false; status: number; error: string };

export interface ParsedVerificaXml {
  faultDetected: boolean;
  faultCode: string | null;
  estadoSol: string;
  numCfdis: number;
  codEstatus: string;
  codigoEstadoSol: string;
  satMsg: string;
  idsPaquetes: string[];
}

export function parseSatVerificaXmlResponse(xmlText: string): ParsedVerificaXml {
  const doc = parseSoapXmlDocument(xmlText);
  const fault = extractSoapFault(doc);
  if (fault) {
    return {
      faultDetected: true,
      faultCode: fault.code,
      estadoSol: '2',
      numCfdis: 0,
      codEstatus: '5000',
      codigoEstadoSol: '5000',
      satMsg: '',
      idsPaquetes: []
    };
  }
  const resultNode = findFirstXmlNode(doc, 'VerificaSolicitudDescargaResult');
  const estadoSol = getXmlAttr(resultNode, 'EstadoSolicitud')?.trim() ?? '';
  const count = getXmlAttr(resultNode, 'NumeroCFDIs')?.trim() ?? '';
  const numCfdis = /^\d+$/.test(count) ? Number(count) : 0;
  const codEstatus = getXmlAttr(resultNode, 'CodEstatus') ?? '5000';
  const codigoEstadoSol = getXmlAttr(resultNode, 'CodigoEstadoSolicitud') ?? codEstatus;
  const satMsg = getXmlAttr(resultNode, 'Mensaje') ?? '';
  const idsPaquetes = [...new Set(extractSoapTagTextList(doc, 'IdsPaquetes'))];
  // Una respuesta incompleta no acredita un rango vacío.
  const emptyRange = codEstatus === '5004' || codigoEstadoSol === '5004';
  const invalidCount = emptyRange
    ? (count !== '' && !/^0+$/.test(count)) || idsPaquetes.length > 0
    : estadoSol === '3' && (!/^\d+$/.test(count) || !Number.isSafeInteger(numCfdis) ||
      (numCfdis === 0 && idsPaquetes.length > 0));
  const faultCode = !resultNode || (!emptyRange && !/^[0-6]$/.test(estadoSol))
    ? 'ESTADO_SOLICITUD_INVALIDO'
    : invalidCount ? 'NUMERO_CFDIS_INVALIDO' : null;

  return {
    faultDetected: faultCode !== null,
    faultCode,
    estadoSol,
    numCfdis,
    codEstatus,
    codigoEstadoSol,
    satMsg,
    idsPaquetes
  };
}

export interface RetryUpdateState {
  retry_count: number;
  next_retry_at: string | null;
  last_error: string | null;
}

export function resolvePackageOutcomeState(params: {
  currentRetryCount: number;
  numCfdis: number;
  codigoEstadoSol: string;
  totalIngested: number;
  skippedDuplicatesTotal: number;
  skippedLockedTotal: number;
  skippedQuotaTotal: number;
  totalParsedAll: number;
  downloadedAnyNonEmptyZip: boolean;
  hadAnyPackageError: boolean;
  truncatedAtLimitAny: boolean;
  allPackagesCompleted: boolean;
  invalidXml?: number;
  foreignRfc?: number;
  previouslyProcessed?: number;
}): {
  nuevoEstado: SatEstadoSolicitud;
  nuevoMensaje: string;
  retryUpdate: RetryUpdateState;
} {
  if (params.hadAnyPackageError) {
    const retryState = computeSatRetryState({
      currentRetryCount: params.currentRetryCount,
      lastError: 'Error parcial al descargar o integrar paquetes SAT'
    });
    const nuevoEstado: SatEstadoSolicitud = retryState.exhausted ? 'ERROR' : 'EN_PROCESO';
    const nuevoMensaje = retryState.exhausted
      ? `SAT 5000: Se alcanzó el máximo de reintentos (${retryState.retry_count}) con errores en paquetes (${params.totalIngested} integrados). Genera una nueva solicitud.`
      : params.totalIngested > 0
        ? `SAT 5000: Se integraron parcialmente ${params.totalIngested} comprobantes a la Bóveda ADD, pero ocurrió un error en parte de los paquetes o bloques. Vuelve a verificar para reintentar el resto.`
        : `SAT 5000: ${params.numCfdis} comprobantes listos en servidores del SAT, pero ocurrió un error al descargar o integrar los paquetes. Vuelve a verificar para reintentar el resto.`;
    return {
      nuevoEstado,
      nuevoMensaje,
      retryUpdate: {
        retry_count: retryState.retry_count,
        next_retry_at: retryState.next_retry_at,
        last_error: retryState.last_error
      }
    };
  }
  if (params.truncatedAtLimitAny) {
    return {
      nuevoEstado: 'PARCIAL',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: null },
      nuevoMensaje: `SAT 5000: Descarga parcial (${params.totalIngested} nuevos, ${params.skippedDuplicatesTotal} existentes): el paquete superó el límite de ${MAX_XML_FILES_PER_PACKAGE} XML o 80 MB. Divide el periodo en rangos más cortos para descargar los comprobantes faltantes.`
    };
  }
  if (params.skippedLockedTotal > 0 || params.skippedQuotaTotal > 0) {
    return {
      nuevoEstado: 'PARCIAL',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: null },
      nuevoMensaje: `SAT 5000: Descarga parcial (${params.totalIngested} nuevos). ${params.skippedLockedTotal} comprobantes omitidos por pertenecer a periodos cerrados y ${params.skippedQuotaTotal} por exceder el cupo mensual de CFDIs del plan. Reabre el periodo o amplía el cupo y vuelve a solicitar el rango.`
    };
  }
  const rejected = (params.invalidXml ?? 0) + (params.foreignRfc ?? 0);
  const accounted = params.totalIngested + params.skippedDuplicatesTotal + (params.previouslyProcessed ?? 0);
  if (rejected || (accounted > 0 && (accounted !== params.numCfdis || !params.allPackagesCompleted))) {
    const detail = `Se identificaron ${accounted} de ${params.numCfdis} comprobantes. ` +
      `XML ilegibles: ${params.invalidXml ?? 0}. RFC ajeno: ${params.foreignRfc ?? 0}. Revisa el paquete y solicita los faltantes.`;
    return {
      nuevoEstado: accounted ? 'PARCIAL' : 'ERROR',
      nuevoMensaje: detail,
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: detail }
    };
  }
  if (params.totalIngested > 0) {
    return {
      nuevoEstado: 'TERMINADA',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: null },
      nuevoMensaje: `SAT 5000: ${params.totalIngested} nuevos y ${params.skippedDuplicatesTotal} existentes en la Bóveda ADD.`
    };
  }
  if (params.downloadedAnyNonEmptyZip && params.totalParsedAll === 0) {
    return {
      nuevoEstado: 'ERROR',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: 'ZIP sin XMLs válidos' },
      nuevoMensaje: `SAT ${params.codigoEstadoSol}: Se descargó el archivo ZIP del SAT (${params.numCfdis} comprobantes reportados), pero no contenía CFDIs XML válidos o legibles (0 comprobantes extraídos).`
    };
  }
  if (accounted > 0) {
    return {
      nuevoEstado: 'TERMINADA',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: null },
      nuevoMensaje: `SAT 5000: los ${accounted} comprobantes ya existían en la Bóveda ADD.`
    };
  }

  const retryState = computeSatRetryState({
    currentRetryCount: params.currentRetryCount,
    lastError: 'Paquete aún no disponible o vacío al descargar'
  });
  return {
    nuevoEstado: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
    retryUpdate: {
      retry_count: retryState.retry_count,
      next_retry_at: retryState.next_retry_at,
      last_error: retryState.last_error
    },
    nuevoMensaje: `SAT 5000: ${params.numCfdis} comprobantes listos en servidores del SAT. Reintentando descarga e integración a Bóveda ADD...`
  };
}

/**
 * Clasifica respuestas terminales distintas a `EstadoSolicitud = 3`:
 * - SAT `5004` significa "No se encontró información" (0 comprobantes en el rango),
 *   incluso si el SAT acompaña `EstadoSolicitud = 5` y `Mensaje = "Solicitud Aceptada"`.
 */
export function resolveTerminalSatStatusOutcome(params: {
  estadoSol: string;
  codEstatus: string;
  codigoEstadoSol: string;
  satMsg: string;
}): {
  nuevoEstado: SatEstadoSolicitud;
  nuevoMensaje: string;
  retryUpdate: RetryUpdateState;
} {
  const { estadoSol, codEstatus, codigoEstadoSol, satMsg } = params;
  if (codEstatus === '5004' || codigoEstadoSol === '5004') {
    return {
      nuevoEstado: 'TERMINADA',
      retryUpdate: { retry_count: 0, next_retry_at: null, last_error: null },
      nuevoMensaje: 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.'
    };
  }
  const trimmedMsg = satMsg.trim();
  const informativeMsg =
    trimmedMsg && !/^solicitud\s+aceptada$/i.test(trimmedMsg) ? trimmedMsg : '';
  const resolvedCode = codigoEstadoSol || estadoSol;
  const fallbackLabel =
    estadoSol === '6'
      ? `Solicitud vencida en servidores del SAT (Código ${resolvedCode})`
      : `Solicitud rechazada o con error en servidores del SAT (Código ${resolvedCode})`;
  return {
    nuevoEstado: 'ERROR',
    retryUpdate: {
      retry_count: 0,
      next_retry_at: null,
      last_error: informativeMsg || fallbackLabel
    },
    nuevoMensaje: informativeMsg
      ? `SAT ${resolvedCode}: ${informativeMsg}`
      : `SAT ${resolvedCode}: ${fallbackLabel}.`
  };
}
