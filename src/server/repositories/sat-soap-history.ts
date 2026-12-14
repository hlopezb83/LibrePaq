import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { querySatCfdiStatusSoap } from '../sat-soap';
import type { SatCfdiStatusCheckResult, SatDownloadRequestRecord } from '../../shared/types';
import { getCfdiById } from './cfdi.repo';
import { getLocalSat69BSituacion } from './cfdi-repo-helpers';

export interface SatRequestDbRow {
  id: string;
  company_id: string;
  id_solicitud_sat: string;
  tipo_solicitud: 'EMITIDOS' | 'RECIBIDOS';
  fecha_inicial: string;
  fecha_final: string;
  estado_solicitud: 'ACEPTADA' | 'EN_PROCESO' | 'TERMINADA' | 'ERROR';
  codigo_estado_sat: string;
  mensaje_sat: string;
  id_paquete_sat: string | null;
  cfdis_descargados: number;
  modo_ejecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  soap_request_xml: string;
  soap_response_xml: string;
  created_at: string;
}

export function getSatDownloadRequests(companyId: string): SatDownloadRequestRecord[] {
  const rows = db
    .query<SatRequestDbRow, [string]>('SELECT * FROM sat_download_requests WHERE company_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(companyId);

  return rows.map((r) => ({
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
    cfdisDescargados: Number(r.cfdis_descargados),
    modoEjecucion: r.modo_ejecucion,
    soapRequestXml: r.soap_request_xml,
    soapResponseXml: r.soap_response_xml,
    createdAt: r.created_at
  }));
}

export async function verifyCfdiStatusViaSatSoap(cfdiId: string): Promise<SatCfdiStatusCheckResult> {
  const cfdi = getCfdiById(cfdiId);
  assertAccountingInvariant(cfdi !== null, 'CFDI_NOT_FOUND', 'CFDI no encontrado.');

  const result = await querySatCfdiStatusSoap({
    rfcEmisor: cfdi.emisorRfc,
    rfcReceptor: cfdi.receptorRfc,
    total: cfdi.total,
    uuid: cfdi.uuid,
    tipoComprobante: cfdi.tipoComprobante,
    xmlRaw: cfdi.xmlRaw,
    currentStatus: cfdi.statusSat,
    isForeignNoCfdi: cfdi.isForeignNoCfdi
  });

  const isNotFoundInSat =
    result.esCancelable === 'No Encontrado en SAT' ||
    result.estatusCancelacion === 'No Encontrado' ||
    result.codigoEstatus.includes('602');
  let effectiveValidacionEfos: SatCfdiStatusCheckResult['validacionEfos'] = result.validacionEfos;
  if (effectiveValidacionEfos !== '100_PRESUNTO_O_DEFINITIVO_69B') {
    const sit69b = String(getLocalSat69BSituacion(cfdi.emisorRfc) || '').toUpperCase();
    if (sit69b.includes('PRESUNTO') || sit69b.includes('DEFINITIV')) {
      effectiveValidacionEfos = '100_PRESUNTO_O_DEFINITIVO_69B';
    }
  }
  const preserveExistingEfosOnNotFound =
    isNotFoundInSat && effectiveValidacionEfos === 'NO_VERIFICADO_TIMEOUT_SAT';

  if (result.modoConsulta === 'SAT_LIVE') {
    if (preserveExistingEfosOnNotFound) {
      db.prepare(
        'UPDATE cfdi_documents SET status_sat = ?, es_cancelable = ?, estatus_cancelacion = ? WHERE id = ?'
      ).run(result.estadoSat, result.esCancelable, result.estatusCancelacion, cfdi.id);
    } else {
      db.prepare(
        'UPDATE cfdi_documents SET status_sat = ?, validacion_efos = ?, es_cancelable = ?, estatus_cancelacion = ? WHERE id = ?'
      ).run(
        result.estadoSat,
        effectiveValidacionEfos,
        result.esCancelable,
        result.estatusCancelacion,
        cfdi.id
      );
    }
  }
  return {
    ...result,
    validacionEfos: preserveExistingEfosOnNotFound
      ? ((cfdi.validacionEfos as SatCfdiStatusCheckResult['validacionEfos'] | null) ?? result.validacionEfos)
      : effectiveValidacionEfos
  };
}
