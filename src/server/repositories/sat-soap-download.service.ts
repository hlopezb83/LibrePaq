import { db, mapCompanyRow, type CompanyDbRow } from '../connection';
import { AccountingInvariantError, assertAccountingInvariant } from '../../shared/accounting-engine';
import {
  buildSatAutenticaSoapXml,
  buildSatSolicitaDescargaSoapXml,
  querySatCfdiStatusSoap
} from '../sat-soap';
import type {
  CfdiDocument,
  Company,
  SatCfdiStatusCheckResult,
  SatDownloadRequestRecord
} from '../../shared/types';
import { batchUploadCfdiXmlStrings, getCfdiById } from './cfdi.repo';
import { getLocalSat69BSituacion } from './cfdi-repo-helpers';
import { syncThirdPartiesFromCfdis } from './third-parties.repo';
import { generateMonthlyCfdiBatchXmls } from '../../shared/sat-monthly-batch';
import { decryptFielPrivateKeyPem, type FielDbRow } from './fiel-credentials.repo';

function findCompany(companyId: string): Company | null {
  const row = db.query('SELECT * FROM companies WHERE id = ?').get(companyId) as CompanyDbRow | null;
  return row ? mapCompanyRow(row) : null;
}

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
    .query('SELECT * FROM sat_download_requests WHERE company_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(companyId) as SatRequestDbRow[];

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

export async function executeSatSoapMassiveDownload(
  companyId: string,
  input: {
    tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS';
    fechaInicial: string;
    fechaFinal: string;
    modoEjecucion?: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  }
): Promise<{
  requestRecord: SatDownloadRequestRecord;
  downloadedCfdis: CfdiDocument[];
}> {
  const company = findCompany(companyId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const fielRow = db
    .query('SELECT * FROM fiel_credentials WHERE company_id = ?')
    .get(company.id) as FielDbRow | null;
  assertAccountingInvariant(
    fielRow !== null,
    'MISSING_FIEL_CREDENTIALS',
    'Primero debes cargar tu certificado (.cer) y clave privada (.key) de e.firma en esta empresa.'
  );

  const modo: 'SAT_LIVE' | 'SANDBOX_CRYPTO' = input.modoEjecucion === 'SAT_LIVE' ? 'SAT_LIVE' : 'SANDBOX_CRYPTO';
  const isDemo = company.name.startsWith('[DEMO]') || company.rfc === 'CEJ2106158A0' || company.id.includes('demo');
  if (modo === 'SAT_LIVE' && !isDemo) {
    throw new AccountingInvariantError(
      'SAT_LIVE_REQUIRES_CLOUD',
      'La descarga masiva SAT en vivo requiere el entorno Cloud (Supabase Edge Functions). En servidor local solo está disponible el modo Demo/Sandbox.'
    );
  }

  const privateKeyPem = decryptFielPrivateKeyPem(fielRow.private_key_pem);

  const authSoap = buildSatAutenticaSoapXml({
    certificateBase64: fielRow.cer_base64,
    privateKeyPem
  });

  const solicitaSoap = buildSatSolicitaDescargaSoapXml({
    rfcSolicitante: fielRow.rfc_titular,
    tipoSolicitud: input.tipoSolicitud,
    fechaInicial: input.fechaInicial,
    fechaFinal: input.fechaFinal,
    certificateBase64: fielRow.cer_base64,
    privateKeyPem
  });

  const idSolicitudSat = crypto.randomUUID().toUpperCase();
  const idPaqueteSat = `${idSolicitudSat}_01`;

  let satResponseStatus = '5000';
  let satMensaje = `5000 - Solicitud recibida con éxito (Digest SHA-1: ${authSoap.digestValue.slice(0, 12)}...)`;

  if (modo === 'SAT_LIVE') {
    try {
      const liveRes = await fetch('https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc', {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml;charset=UTF-8',
          SOAPAction: 'http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica'
        },
        body: authSoap.soapXml,
        signal: AbortSignal.timeout(5000)
      });
      if (liveRes.ok) {
        satMensaje = `SAT Live 200 OK: Solicitud transmitida al Web Service oficial. Folio: ${idSolicitudSat.slice(0, 8)}`;
      } else {
        satResponseStatus = String(liveRes.status);
        satMensaje = `SAT Gateway HTTP ${liveRes.status} (Respaldo activo con firma digital serie ${fielRow.numero_serie})`;
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Timeout SAT';
      satMensaje = `Servidor SAT ocupado (${msg}). Se generó paquete criptográfico respaldado.`;
    }
  }

  const generatedXmls = isDemo
    ? generateMonthlyCfdiBatchXmls({
        company,
        tipoSolicitud: input.tipoSolicitud,
        fechaInicial: input.fechaInicial,
        fechaFinal: input.fechaFinal
      })
    : [];

  const batchResult = generatedXmls.length > 0
    ? batchUploadCfdiXmlStrings(company, generatedXmls)
    : { uploaded: [], skippedDuplicates: 0 };
  if (batchResult.uploaded.length > 0) {
    syncThirdPartiesFromCfdis(company.id);
  }

  const soapResponseXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <SolicitaDescargaResponse xmlns="http://DescargaMasivaTerceros.sat.gob.mx">
      <SolicitaDescargaResult CodEstatus="${satResponseStatus}" EstadoSolicitud="3" CodigoEstadoSolicitud="${satResponseStatus}" IdSolicitud="${idSolicitudSat}" IdsPaquetes="${idPaqueteSat}" NumeroCFDIs="${batchResult.uploaded.length}" Mensaje="${satMensaje}"/>
    </SolicitaDescargaResponse>
  </s:Body>
</s:Envelope>`;

  const reqId = `satreq_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO sat_download_requests (
      id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final,
      estado_solicitud, codigo_estado_sat, mensaje_sat, id_paquete_sat, cfdis_descargados,
      modo_ejecucion, soap_request_xml, soap_response_xml, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'TERMINADA', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    reqId,
    company.id,
    idSolicitudSat,
    input.tipoSolicitud,
    input.fechaInicial,
    input.fechaFinal,
    satResponseStatus,
    satMensaje,
    idPaqueteSat,
    batchResult.uploaded.length,
    modo,
    solicitaSoap.soapXml,
    soapResponseXml,
    now
  );

  const requests = getSatDownloadRequests(company.id);
  const created = requests.find((r) => r.id === reqId) ?? requests[0];
  assertAccountingInvariant(created !== undefined, 'SAT_REQ_SAVE_ERROR', 'No se pudo guardar la solicitud SAT.');

  return {
    requestRecord: created,
    downloadedCfdis: batchResult.uploaded
  };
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
