import {
  buildSatSolicitaDescargaSoapXml,
  escapeXmlAttr,
  fetchSatWithRetry
} from './crypto-helpers.ts';
import {
  getSatAuthToken,
  parseSatSolicitaXmlResponse,
  resolveCompanyFielCredentials,
  type SatRequestPayload,
  type SatRequestRecordDto,
  type SupabaseClient
} from './sat-client.ts';

export { parseSatSolicitaXmlResponse, type SatRequestRecordDto };

interface SingleSolicitaResult {
  ok: true;
  requestRecord: SatRequestRecordDto;
}

interface SingleSolicitaError {
  ok: false;
  status: number;
  error: string;
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS';
}

export type SolicitaDescargaServiceResult =
  | {
      ok: true;
      status: 200;
      requestRecord: SatRequestRecordDto;
      requestRecords: SatRequestRecordDto[];
      partialErrors?: Array<{ tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS'; error: string }>;
      hasPrivateKey: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
    };

async function executeSingleSatSolicitaDescarga(params: {
  supabase: SupabaseClient;
  companyId: string;
  companyRfc: string;
  tipoSat: 'RECIBIDOS' | 'EMITIDOS';
  fechaInicial: string;
  fechaFinal: string;
  fechaFinalTime?: string;
  estadoComprobante?: 'Vigente' | 'Cancelado' | 'Todos';
  modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  cerBase64: string;
  privateKeyPem: string;
  authHeader: string | null;
}): Promise<SingleSolicitaResult | SingleSolicitaError> {
  const {
    supabase, companyId, companyRfc, tipoSat, fechaInicial, fechaFinal,
    fechaFinalTime, estadoComprobante, modoEjecucion, cerBase64, privateKeyPem, authHeader
  } = params;

  // La columna es NOT NULL. Sólo la simulación genera folios, el id interno es independiente.
  let idSolicitudSat = modoEjecucion === 'SAT_LIVE' ? '' : crypto.randomUUID().toUpperCase();
  let liveStatus = '5000';
  let mensajeSat = `SAT 5000: Solicitud (${tipoSat}) transmitida al Web Service oficial. Folio asignado: ${idSolicitudSat.slice(0, 8)}. El SAT está empaquetando los comprobantes.`;

  if (modoEjecucion === 'SAT_LIVE') {
    if (!privateKeyPem || !cerBase64 || !authHeader) {
      return {
        ok: false,
        status: 400,
        tipoSolicitud: tipoSat,
        error: `No hay credenciales e.firma (.cer y llave privada) válidas para ejecutar la descarga SAT_LIVE (${tipoSat}).`
      };
    }
    try {
      const soapActionHeader =
        tipoSat === 'EMITIDOS'
          ? 'http://DescargaMasivaTerceros.sat.gob.mx/ISolicitaDescargaService/SolicitaDescargaEmitidos'
          : 'http://DescargaMasivaTerceros.sat.gob.mx/ISolicitaDescargaService/SolicitaDescargaRecibidos';

      const { soapXml: solXml } = buildSatSolicitaDescargaSoapXml({
        rfcSolicitante: companyRfc,
        tipoSolicitud: tipoSat,
        fechaInicial,
        fechaFinal,
        fechaFinalTime,
        estadoComprobante,
        certificateBase64: cerBase64,
        privateKeyPem
      });

      const solRes = await fetchSatWithRetry(
        'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/SolicitaDescargaService.svc',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'text/xml;charset=UTF-8',
            SOAPAction: soapActionHeader,
            Authorization: authHeader
          },
          body: solXml,
          signal: AbortSignal.timeout(10000)
        }
      );

      if (!solRes.ok) {
        const errBody = await solRes.text().catch(() => '');
        return {
          ok: false,
          status: 502,
          tipoSolicitud: tipoSat,
          error: `El Web Service del SAT devolvió HTTP ${solRes.status} al solicitar descarga (${tipoSat}).${errBody ? ` ${errBody.slice(0, 180)}` : ''}`
        };
      }

      const solText = await solRes.text();
      const parsed = parseSatSolicitaXmlResponse(solText);
      if (parsed.fault) {
        const codeInfo = parsed.fault.code ? ` (${parsed.fault.code})` : '';
        return {
          ok: false,
          status: 502,
          tipoSolicitud: tipoSat,
          error: `Falla SOAP del SAT al solicitar descarga ${tipoSat}${codeInfo}.`
        };
      }
      if (parsed.codEstatus) liveStatus = parsed.codEstatus;
      const satMsg = parsed.mensaje || '';
      const isEmpty5004 = liveStatus === '5004';

      if (parsed.idSolicitud && liveStatus === '5000') {
        idSolicitudSat = parsed.idSolicitud.toUpperCase();
        mensajeSat = `SAT 5000: Solicitud (${tipoSat}) aceptada por los servidores del SAT. Folio oficial: ${idSolicitudSat.slice(0, 8)}. El SAT está preparando el paquete.`;
      } else if (isEmpty5004) {
        if (parsed.idSolicitud) idSolicitudSat = parsed.idSolicitud.toUpperCase();
        mensajeSat = 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.';
      } else {
        const errDetail = satMsg || `Código ${liveStatus}`;
        return {
          ok: false,
          status: 400,
          tipoSolicitud: tipoSat,
          error: `El SAT no aceptó la solicitud ${tipoSat} (${errDetail}). Verifica que el periodo no exceda el día de hoy.`
        };
      }
    } catch (soapErr) {
      console.warn('[SAT SOAP Sync Error]', tipoSat, soapErr);
      const errDetail = soapErr instanceof Error ? soapErr.message : 'Error al comunicar con SAT';
      return {
        ok: false,
        status: 502,
        tipoSolicitud: tipoSat,
        error: `Error de conexión con clouda.sat.gob.mx (${tipoSat}): ${errDetail}`
      };
    }
  }

  const now = new Date().toISOString();
  const initialStatus = liveStatus === '5004' ? 'TERMINADA' : 'ACEPTADA';
  const requestRecord: SatRequestRecordDto = {
    id: `satreq_${crypto.randomUUID().slice(0, 8)}`,
    companyId,
    idSolicitudSat,
    tipoSolicitud: tipoSat,
    fechaInicial,
    fechaFinal,
    estadoSolicitud: initialStatus,
    codigoEstadoSat: liveStatus,
    mensajeSat,
    idPaqueteSat: modoEjecucion === 'SAT_LIVE' ? null : `${idSolicitudSat}_01`,
    cfdisDescargados: 0,
    modoEjecucion,
    soapRequestXml: `<SolicitaDescarga xmlns="http://DescargaMasivaTerceros.sat.gob.mx" RfcSolicitante="${escapeXmlAttr(companyRfc)}" TipoSolicitud="${escapeXmlAttr(tipoSat)}"/>`,
    soapResponseXml: `<SolicitaDescargaResult CodEstatus="${escapeXmlAttr(liveStatus)}" EstadoSolicitud="${initialStatus === 'TERMINADA' ? '3' : '1'}"${idSolicitudSat ? ` IdSolicitud="${escapeXmlAttr(idSolicitudSat)}"` : ''}/>`,
    createdAt: now
  };

  const { error: insertErr } = await supabase.from('sat_download_requests').insert({
    id: requestRecord.id,
    company_id: requestRecord.companyId,
    id_solicitud_sat: requestRecord.idSolicitudSat,
    tipo_solicitud: requestRecord.tipoSolicitud,
    fecha_inicial: requestRecord.fechaInicial,
    fecha_final: requestRecord.fechaFinal,
    estado_solicitud: requestRecord.estadoSolicitud,
    codigo_estado_sat: requestRecord.codigoEstadoSat,
    mensaje_sat: requestRecord.mensajeSat,
    id_paquete_sat: requestRecord.idPaqueteSat,
    cfdis_descargados: 0,
    modo_ejecucion: requestRecord.modoEjecucion,
    soap_request_xml: requestRecord.soapRequestXml,
    soap_response_xml: requestRecord.soapResponseXml,
    backoff_minutes: 2,
    next_retry_at: initialStatus === 'TERMINADA' ? null : new Date(Date.now() + 2 * 60_000).toISOString(),
    created_at: requestRecord.createdAt
  });

  if (insertErr) {
    return {
      ok: false,
      status: 500,
      tipoSolicitud: tipoSat,
      error: `Error guardando solicitud ${tipoSat} en base de datos: ${insertErr.message}`
    };
  }

  return { ok: true, requestRecord };
}

export async function requestSatDownload(
  supabase: SupabaseClient,
  payload: SatRequestPayload
): Promise<SolicitaDescargaServiceResult> {
  let {
    companyId,
    companyRfc = '',
    fechaInicial = '2026-10-01',
    fechaFinal = '2026-10-31',
    tipoSolicitud = 'RECIBIDOS',
    modoEjecucion = 'SAT_LIVE'
  } = payload;

  const creds = await resolveCompanyFielCredentials(supabase, companyId, companyRfc);
  if (creds.rfcMismatch) {
    return {
      ok: false,
      status: 400,
      error: 'La e.firma almacenada no corresponde al RFC de la empresa. Vuelve a registrar la e.firma correcta.'
    };
  }
  if (creds.decryptionError) {
    return { ok: false, status: 400, code: 'FIEL_REAUTH_REQUIRED', error: creds.decryptionError };
  }
  companyRfc = creds.companyRfc;
  if (!companyRfc) {
    return { ok: false, status: 400, error: 'companyRfc es requerido para la solicitud al SAT' };
  }
  if (modoEjecucion === 'SAT_LIVE' && (!creds.privateKeyPem || !creds.cerBase64)) {
    return {
      ok: false,
      status: 400,
      error: 'No se encontraron credenciales e.firma (.cer y llave privada) para esta empresa. Registra tu e.firma antes de solicitar descargas al SAT.'
    };
  }

  // Clamping de fechaFinal y hora actual en horario oficial CDMX (America/Mexico_City) para prevenir error 301 del SAT
  const nowDate = new Date();
  const todayIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(nowDate);
  const cdmxTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Mexico_City',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(nowDate);
  if (fechaFinal > todayIso) fechaFinal = todayIso;
  if (fechaInicial > fechaFinal) fechaInicial = fechaFinal;
  const fechaFinalTime = fechaFinal === todayIso ? cdmxTime : '23:59:59';
  const estadoComprobante = (payload as SatRequestPayload & {
    estadoComprobante?: 'Vigente' | 'Cancelado' | 'Todos';
  }).estadoComprobante;

  let authHeader: string | null = null;
  if (creds.privateKeyPem && creds.cerBase64 && modoEjecucion === 'SAT_LIVE') {
    try {
      const rawToken = await getSatAuthToken(creds.cerBase64, creds.privateKeyPem);
      authHeader = rawToken.startsWith('WRAP') ? rawToken : `WRAP access_token="${rawToken}"`;
    } catch (authErr) {
      console.warn('[SAT SOAP Auth Error]', authErr);
      const errDetail = authErr instanceof Error ? authErr.message : 'Error al autenticar con SAT';
      return { ok: false, status: 502, error: `Error de conexión con clouda.sat.gob.mx: ${errDetail}` };
    }
  }

  const tiposToRequest: Array<'RECIBIDOS' | 'EMITIDOS'> =
    tipoSolicitud === 'AMBOS'
      ? ['RECIBIDOS', 'EMITIDOS']
      : [tipoSolicitud === 'EMITIDOS' ? 'EMITIDOS' : 'RECIBIDOS'];

  const requestRecords: SatRequestRecordDto[] = [];
  const requestErrors: SingleSolicitaError[] = [];

  for (const tipoSat of tiposToRequest) {
    const outcome = await executeSingleSatSolicitaDescarga({
      supabase, companyId, companyRfc, tipoSat, fechaInicial, fechaFinal,
      fechaFinalTime, estadoComprobante, modoEjecucion,
      cerBase64: creds.cerBase64, privateKeyPem: creds.privateKeyPem, authHeader
    });
    if (outcome.ok) requestRecords.push(outcome.requestRecord);
    else requestErrors.push(outcome);
  }

  if (requestRecords.length === 0) {
    const firstErr = requestErrors[0];
    return {
      ok: false,
      status: firstErr?.status || 502,
      error: firstErr?.error || 'No se pudo registrar la solicitud ante el SAT'
    };
  }

  return {
    ok: true,
    status: 200,
    requestRecord: requestRecords[0]!,
    requestRecords,
    ...(requestErrors.length > 0
      ? {
          partialErrors: requestErrors.map((e) => ({
            tipoSolicitud: e.tipoSolicitud,
            error: e.error
          }))
        }
      : {}),
    hasPrivateKey: Boolean(creds.privateKeyPem)
  };
}
