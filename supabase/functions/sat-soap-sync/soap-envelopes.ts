import { computeSha1Base64, signRsaSha1Base64 } from './fiel-crypto.ts';

export function escapeXmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildEnvelopedSignatureBlock(canonicalTarget: string, certificateBase64: string, privateKeyPem: string): string {
  const digestValue = computeSha1Base64(canonicalTarget);
  const signedInfoCanonical = `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod><Reference URI=""><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform></Transforms><DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod><DigestValue>${digestValue}</DigestValue></Reference></SignedInfo>`;
  const signatureValue = signRsaSha1Base64(signedInfoCanonical, privateKeyPem);
  return `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">
          ${signedInfoCanonical}
          <SignatureValue>${signatureValue}</SignatureValue>
          <KeyInfo>
            <X509Data>
              <X509Certificate>${certificateBase64}</X509Certificate>
            </X509Data>
          </KeyInfo>
        </Signature>`;
}

/**
 * Genera sobre SOAP 1.1 para Autentica del SAT con WS-Security firmado
 */
export function buildSatAutenticaSoapXml(params: {
  certificateBase64: string;
  privateKeyPem: string;
  createdIso?: string;
  expiresIso?: string;
}): { soapXml: string } {
  const now = params.createdIso ? new Date(params.createdIso) : new Date();
  const exp = params.expiresIso ? new Date(params.expiresIso) : new Date(now.getTime() + 5 * 60 * 1000);
  const created = now.toISOString();
  const expires = exp.toISOString();
  const uuidToken = `uuid-${crypto.randomUUID()}-1`;

  const timestampCanonical = `<u:Timestamp xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" u:Id="_0"><u:Created>${created}</u:Created><u:Expires>${expires}</u:Expires></u:Timestamp>`;
  const digestValue = computeSha1Base64(timestampCanonical);

  const signedInfoCanonical = `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod><Reference URI="#_0"><Transforms><Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></Transform></Transforms><DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod><DigestValue>${digestValue}</DigestValue></Reference></SignedInfo>`;
  const signatureValue = signRsaSha1Base64(signedInfoCanonical, params.privateKeyPem);

  const soapXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">
  <s:Header>
    <o:Security s:mustUnderstand="1" xmlns:o="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
      ${timestampCanonical}
      <o:BinarySecurityToken u:Id="${uuidToken}" ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3" EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${params.certificateBase64}</o:BinarySecurityToken>
      <Signature xmlns="http://www.w3.org/2000/09/xmldsig#">
        ${signedInfoCanonical}
        <SignatureValue>${signatureValue}</SignatureValue>
        <KeyInfo>
          <o:SecurityTokenReference>
            <o:Reference ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3" URI="#${uuidToken}"/>
          </o:SecurityTokenReference>
        </KeyInfo>
      </Signature>
    </o:Security>
  </s:Header>
  <s:Body>
    <Autentica xmlns="http://DescargaMasivaTerceros.gob.mx"/>
  </s:Body>
</s:Envelope>`;

  return { soapXml };
}

/**
 * Genera sobre SOAP para SolicitaDescarga (Emitidos o Recibidos) firmado con XML-DSig
 */
export function buildSatSolicitaDescargaSoapXml(params: {
  rfcSolicitante: string;
  tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS';
  fechaInicial: string;
  fechaFinal: string;
  fechaFinalTime?: string;
  metadata?: boolean;
  estadoComprobante?: 'Vigente' | 'Cancelado' | 'Todos';
  certificateBase64: string;
  privateKeyPem: string;
}): { soapXml: string } {
  const rfc = escapeXmlAttr(params.rfcSolicitante.toUpperCase());
  const operationTag = params.tipoSolicitud === 'EMITIDOS' ? 'SolicitaDescargaEmitidos' : 'SolicitaDescargaRecibidos';
  const rfcFilterAttr = params.tipoSolicitud === 'EMITIDOS' ? `RfcEmisor="${rfc}"` : `RfcReceptor="${rfc}"`;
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

  const solicitudCanonical = `<des:${operationTag} xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx"><des:solicitud EstadoComprobante="${escapeXmlAttr(estadoComprobante)}" FechaFinal="${escapeXmlAttr(fechaFinalIso)}" FechaInicial="${escapeXmlAttr(fechaInicialIso)}" ${rfcFilterAttr} RfcSolicitante="${rfc}" TipoSolicitud="${format}"></des:solicitud></des:${operationTag}>`;
  const signatureXml = buildEnvelopedSignatureBlock(solicitudCanonical, params.certificateBase64, params.privateKeyPem);

  const soapXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:des="http://DescargaMasivaTerceros.sat.gob.mx" xmlns:xd="http://www.w3.org/2000/09/xmldsig#">
  <s:Header/>
  <s:Body>
    <des:${operationTag}>
      <des:solicitud EstadoComprobante="${escapeXmlAttr(estadoComprobante)}" FechaFinal="${escapeXmlAttr(fechaFinalIso)}" FechaInicial="${escapeXmlAttr(fechaInicialIso)}" ${rfcFilterAttr} RfcSolicitante="${rfc}" TipoSolicitud="${format}">
        ${signatureXml}
      </des:solicitud>
    </des:${operationTag}>
  </s:Body>
</s:Envelope>`;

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
  const signatureXml = buildEnvelopedSignatureBlock(solicitudCanonical, params.certificateBase64, params.privateKeyPem);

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
  const signatureXml = buildEnvelopedSignatureBlock(peticionCanonical, params.certificateBase64, params.privateKeyPem);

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
