import {
  buildEnvelopedSignatureBlock, buildSatAutenticaSoapXml as authenticate, buildSignedDownload, type SatDownloadRequest
} from '../_shared/sat-soap.ts';

export function escapeXmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSatAutenticaSoapXml(params: Parameters<typeof authenticate>[0]) {
  const { soapXml } = authenticate(params);
  return { soapXml };
}

export function buildSatSolicitaDescargaSoapXml(params: SatDownloadRequest & {
  fechaFinalTime?: string;
  metadata?: boolean;
  estadoComprobante?: 'Vigente' | 'Cancelado' | 'Todos';
}): { soapXml: string } {
  const rfc = escapeXmlAttr(params.rfcSolicitante.toUpperCase());
  const fechaFinalIso = params.fechaFinal.includes('T')
    ? params.fechaFinal
    : `${params.fechaFinal}T${params.fechaFinalTime || '23:59:59'}`;
  const fechaInicialIso = params.fechaInicial.includes('T')
    ? params.fechaInicial
    : `${params.fechaInicial}T00:00:00`;
  const rawEstado = params.estadoComprobante?.trim().toLowerCase();
  const format = params.metadata ? 'Metadata' : 'CFDI';
  const estadoComprobante = params.metadata ? 'Todos' :
    params.tipoSolicitud === 'EMITIDOS' && rawEstado
      ? rawEstado === 'todos'
        ? 'Todos'
        : rawEstado === 'cancelado'
          ? 'Cancelado'
          : 'Vigente'
      : 'Vigente';

  const { soapXml } = buildSignedDownload(params, {
    rfc, format, estadoComprobante: escapeXmlAttr(estadoComprobante),
    fechaFinalIso: escapeXmlAttr(fechaFinalIso),
    fechaInicialIso: escapeXmlAttr(fechaInicialIso)
  });
  return { soapXml };
}

/**
 * Genera sobre SOAP para VerificaSolicitudDescarga
 */
export function buildSatVerificaDescargaSoapXml(params: {
  rfcSolicitante: string;
  idSolicitudSat: string;
  certificateBase64: string;
  privateKeyPem: string;
}): { soapXml: string } {
  const rfc = escapeXmlAttr(params.rfcSolicitante.toUpperCase());
  const idSol = escapeXmlAttr(params.idSolicitudSat);

  const solicitudCanonical = `<des:VerificaSolicitudDescarga xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx"><des:solicitud IdSolicitud="${idSol}" RfcSolicitante="${rfc}"></des:solicitud></des:VerificaSolicitudDescarga>`;
  const { signatureXml } = buildEnvelopedSignatureBlock(solicitudCanonical, params.certificateBase64, params.privateKeyPem);

  const soapXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx">
  <s:Header/>
  <s:Body>
    <des:VerificaSolicitudDescarga>
      <des:solicitud IdSolicitud="${idSol}" RfcSolicitante="${rfc}">
        ${signatureXml}
      </des:solicitud>
    </des:VerificaSolicitudDescarga>
  </s:Body>
</s:Envelope>`;

  return { soapXml };
}

/**
 * Genera sobre SOAP para DescargaMasiva
 */
export function buildSatDescargaPaqueteSoapXml(params: {
  rfcSolicitante: string;
  idPaqueteSat: string;
  certificateBase64: string;
  privateKeyPem: string;
}): { soapXml: string } {
  const rfc = escapeXmlAttr(params.rfcSolicitante.toUpperCase());
  const idPaq = escapeXmlAttr(params.idPaqueteSat);

  const peticionCanonical = `<des:PeticionDescargaMasivaTercerosEntrada xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx"><des:peticionDescarga IdPaquete="${idPaq}" RfcSolicitante="${rfc}"></des:peticionDescarga></des:PeticionDescargaMasivaTercerosEntrada>`;
  const { signatureXml } = buildEnvelopedSignatureBlock(peticionCanonical, params.certificateBase64, params.privateKeyPem);

  const soapXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx">
  <s:Header/>
  <s:Body>
    <des:PeticionDescargaMasivaTercerosEntrada>
      <des:peticionDescarga IdPaquete="${idPaq}" RfcSolicitante="${rfc}">
        ${signatureXml}
      </des:peticionDescarga>
    </des:PeticionDescargaMasivaTercerosEntrada>
  </s:Body>
</s:Envelope>`;

  return { soapXml };
}
