import { apiClient } from '../../../lib/api-client';
import { isSupabaseConfigured } from '../../../lib/cloud-session';
import type { CfdiDocument, SatDownloadRequestRecord } from '../../../shared/types';
export { SAT_TIPO_SOLICITUD_OPTS, summarizeSatRequestsForRange } from './resumenSolicitudesSat';

export interface SatAmbosDownloadOutcome {
  requestRecord: SatDownloadRequestRecord;
  receivedRecord?: SatDownloadRequestRecord;
  emittedRecord?: SatDownloadRequestRecord;
  totalCount: number;
  partialError: string | null;
  tipoDescarga: 'AMBOS' | 'RECIBIDOS' | 'EMITIDOS';
}

export interface ExecuteSatSoapDownloadResponse {
  requestRecord: SatDownloadRequestRecord;
  requestRecords?: SatDownloadRequestRecord[];
  partialErrors?: Array<{ tipoSolicitud: string; error: string }>;
  downloadedCfdis: CfdiDocument[];
}

function detectIsLocalEnvironment(): boolean {
  if (typeof window === 'undefined') return true;
  return (
    !isSupabaseConfigured ||
    (window.location.hostname === 'localhost' && !window.location.search.includes('cloud=true'))
  );
}

export async function executeSatSoapDownloadWithSummary(params: {
  companyId: string;
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
  fechaInicial: string;
  fechaFinal: string;
  modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  isDemoCompany?: boolean;
  isLocal?: boolean;
  executeDownload?: (payload: {
    companyId: string;
    tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
    fechaInicial: string;
    fechaFinal: string;
    modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
    isDemoCompany?: boolean;
  }) => Promise<ExecuteSatSoapDownloadResponse>;
}): Promise<SatAmbosDownloadOutcome> {
  const isLocal = params.isLocal ?? detectIsLocalEnvironment();
  const runDownload =
    params.executeDownload ?? ((payload) => apiClient.executeSatSoapDownload(payload));

  const exec = (tipo: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS') =>
    runDownload({
      companyId: params.companyId,
      tipoSolicitud: tipo,
      fechaInicial: params.fechaInicial,
      fechaFinal: params.fechaFinal,
      modoEjecucion: params.modoEjecucion,
      isDemoCompany: params.isDemoCompany
    });

  if (params.tipoSolicitud !== 'AMBOS') {
    const res = await exec(params.tipoSolicitud);
    return {
      requestRecord: res.requestRecord,
      receivedRecord: params.tipoSolicitud === 'RECIBIDOS' ? res.requestRecord : undefined,
      emittedRecord: params.tipoSolicitud === 'EMITIDOS' ? res.requestRecord : undefined,
      totalCount: res.downloadedCfdis.length,
      partialError: null,
      tipoDescarga: params.tipoSolicitud
    };
  }

  if (!isLocal) {
    const res = await exec('AMBOS');
    const records = res.requestRecords ?? [res.requestRecord];
    const receivedRecord =
      records.find((r) => r.tipoSolicitud === 'RECIBIDOS') ??
      (res.requestRecord.tipoSolicitud === 'RECIBIDOS' ? res.requestRecord : undefined);
    const emittedRecord =
      records.find((r) => r.tipoSolicitud === 'EMITIDOS') ??
      (res.requestRecord.tipoSolicitud === 'EMITIDOS' ? res.requestRecord : undefined);
    const partialError =
      res.partialErrors && res.partialErrors.length > 0
        ? res.partialErrors.map((e) => `${e.tipoSolicitud} falló (${e.error})`).join(' • ')
        : null;
    return {
      requestRecord: emittedRecord || receivedRecord || res.requestRecord,
      receivedRecord,
      emittedRecord,
      totalCount: res.downloadedCfdis.length,
      partialError,
      tipoDescarga: 'AMBOS'
    };
  }

  let rRec: ExecuteSatSoapDownloadResponse | null = null;
  let rEmit: ExecuteSatSoapDownloadResponse | null = null;
  let recErr: string | null = null;
  let emitErr: string | null = null;

  try {
    rRec = await exec('RECIBIDOS');
  } catch (err: unknown) {
    recErr = err instanceof Error ? err.message : String(err);
  }

  await new Promise((resolve) => setTimeout(resolve, 1500));

  try {
    rEmit = await exec('EMITIDOS');
  } catch (err: unknown) {
    emitErr = err instanceof Error ? err.message : String(err);
  }

  if (!rRec && !rEmit) {
    throw new Error(`Recibidas: ${recErr || 'error'} • Emitidas: ${emitErr || 'error'}`);
  }

  const partialError = recErr
    ? `Recibidas falló (${recErr})`
    : emitErr
    ? `Emitidas falló (${emitErr})`
    : null;

  return {
    requestRecord: (rEmit || rRec)!.requestRecord,
    receivedRecord: rRec?.requestRecord,
    emittedRecord: rEmit?.requestRecord,
    totalCount: (rRec?.downloadedCfdis.length ?? 0) + (rEmit?.downloadedCfdis.length ?? 0),
    partialError,
    tipoDescarga: 'AMBOS'
  };
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const base64 = result.includes(',') ? (result.split(',')[1] ?? '') : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function triggerDownloadBase64File(filename: string, base64Content: string) {
  const binary = atob(base64Content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
