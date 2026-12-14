import { soapRequests, readStoredValue } from '../storage-contracts';
import type { SatDownloadRequestRecord } from '../../shared/types';

const STORAGE_SOAP_KEY = 'librepaq_soap_requests_';

export function mapDbSatRequest(r: Record<string, unknown>): SatDownloadRequestRecord {
  return soapRequests.element.parse({
    id: r.id,
    companyId: r.company_id,
    idSolicitudSat: r.id_solicitud_sat,
    tipoSolicitud: r.tipo_solicitud,
    fechaInicial: r.fecha_inicial,
    fechaFinal: r.fecha_final,
    estadoSolicitud: r.estado_solicitud,
    codigoEstadoSat: r.codigo_estado_sat,
    mensajeSat: r.mensaje_sat,
    idPaqueteSat: r.id_paquete_sat,
    cfdisDescargados: r.cfdis_descargados,
    modoEjecucion: r.modo_ejecucion,
    soapRequestXml: r.soap_request_xml,
    soapResponseXml: r.soap_response_xml,
    createdAt: r.created_at
  });
}

export function readSoapRequestsFromStorage(companyId: string): SatDownloadRequestRecord[] {
  try {
    if (typeof window === 'undefined') return [];
    const stored = window.localStorage?.getItem(`${STORAGE_SOAP_KEY}${companyId}`);
    const rows = stored ? readStoredValue(stored, soapRequests) : null;
    return rows?.filter((row) => row.companyId === companyId) ?? [];
  } catch {
    return [];
  }
}

export function saveSoapRequestToStorage(
  companyId: string,
  record: SatDownloadRequestRecord,
  existing: SatDownloadRequestRecord[]
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage || record.companyId !== companyId) return;
    const updated = [record, ...existing.filter(row => row.companyId === companyId)].slice(0, 30);
    window.localStorage.setItem(`${STORAGE_SOAP_KEY}${companyId}`, JSON.stringify(updated));
  } catch (err) {
    console.warn('[SAT SOAP] No se pudo guardar historial SOAP en almacenamiento local:', err);
  }
}

export function buildDemoSatDownloadRecords(params: {
  companyId: string;
  companyRfc: string;
  effectiveTipos: ReadonlyArray<'EMITIDOS' | 'RECIBIDOS'>;
  fechaInicial: string;
  fechaFinal: string;
  modo: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  uploadedCount: number;
}): SatDownloadRequestRecord[] {
  const now = new Date().toISOString();
  return params.effectiveTipos.map((tipo, idx) => {
    const idSolicitudSat = crypto.randomUUID().toUpperCase();
    return {
      id: `satreq_${crypto.randomUUID().slice(0, 8)}`,
      companyId: params.companyId,
      idSolicitudSat,
      tipoSolicitud: tipo,
      fechaInicial: params.fechaInicial,
      fechaFinal: params.fechaFinal,
      estadoSolicitud: 'TERMINADA',
      codigoEstadoSat: '5000',
      mensajeSat: params.modo === 'SAT_LIVE'
        ? `SAT Live (Demo): Sincronizado. Folio ${idSolicitudSat.slice(0, 8)}`
        : '5000 - Solicitud recibida y paquete criptográfico importado en Sandbox',
      idPaqueteSat: `${idSolicitudSat}_01`,
      cfdisDescargados: idx === 0 ? params.uploadedCount : 0,
      modoEjecucion: params.modo,
      soapRequestXml: `<SolicitaDescarga xmlns="http://DescargaMasivaTerceros.sat.gob.mx" RfcSolicitante="${params.companyRfc}" TipoSolicitud="${tipo}"/>`,
      soapResponseXml: `<SolicitaDescargaResult CodEstatus="5000" EstadoSolicitud="1" CodigoEstadoSolicitud="5000" IdSolicitud="${idSolicitudSat}"/>`,
      createdAt: now
    };
  });
}
