import type { EmbeddedTestCerEnvelope } from './fiel-demo-credentials';
import { X509Certificate, createHash, createPrivateKey, createPublicKey, createSign } from 'node:crypto';
import { readTestCer } from '../shared/embedded-test-cer';
import { escapeXmlAttr } from '../shared/xml-utils';
import { buildSignedDownload, decodeSatSerialNumber, SAT_TEST_FIEL_RFC, type SatDownloadRequest } from '../../supabase/functions/_shared/sat-soap';
export { decodeSatSerialNumber, SAT_TEST_FIEL_RFC };
export { buildSatAutenticaSoapXml } from '../../supabase/functions/_shared/sat-soap';
export { querySatCfdiStatusSoap } from '../lib/sat-cfdi-status-client';
export { generateTestFielCredentials } from './fiel-demo-credentials';

export interface ParsedFielCertificate {
  rfcTitular: string;
  nombreTitular: string;
  numeroSerieCertificado: string;
  validFrom: string;
  validTo: string;
  isExpired: boolean;
  sha1Fingerprint: string;
  certificateBase64: string;
  privateKeyPem: string;
}

function isTestFielAllowed(): boolean {
  return (process.env.ALLOW_SAT_TEST_FIEL || '').trim().toLowerCase() === 'true';
}

function normalizeBase64Input(input: string): Buffer {
  const trimmed = input
    .trim()
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  return Buffer.from(trimmed, 'base64');
}

function extractRfcFromX509Subject(subject: string, fallbackRfc: string): string {
  const match = subject.match(/([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})/i);
  return match && match[1] ? match[1].toUpperCase() : fallbackRfc.toUpperCase();
}

function extractNameFromX509Subject(subject: string, fallbackName: string): string {
  const cnMatch = subject.match(/CN=([^,\n/]+)/i);
  if (cnMatch && cnMatch[1]) return cnMatch[1].trim();
  const oMatch = subject.match(/O=([^,\n/]+)/i);
  if (oMatch && oMatch[1]) return oMatch[1].trim();
  return fallbackName;
}

/**
 * Valida criptográficamente el certificado .cer (DER X.509 o envoltorio de prueba) y
 * desencripta la llave privada .key (PKCS#8 DER/PEM) verificando la contraseña y correspondencia RSA.
 */
export function parseAndValidateFielCredentials(params: {
  cerBase64: string;
  keyBase64: string;
  passphrase: string;
  fallbackRfc: string;
  fallbackNombre: string;
}): ParsedFielCertificate {
  const { cerBase64, keyBase64, passphrase, fallbackRfc, fallbackNombre } = params;
  if (!cerBase64.trim()) {
    throw new Error('Debes seleccionar el archivo de certificado (.cer) de la e.firma.');
  }
  if (!keyBase64.trim()) {
    throw new Error('Debes seleccionar el archivo de clave privada (.key) de la e.firma.');
  }
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Debes ingresar la contraseña de la clave privada (.key).');
  }

  const cerBuffer = normalizeBase64Input(cerBase64);
  const keyBuffer = normalizeBase64Input(keyBase64);
  const sha1Fingerprint = createHash('sha1').update(cerBuffer).digest('hex').toUpperCase();

  let privateKeyObj;
  try {
    privateKeyObj = createPrivateKey({
      key: keyBuffer,
      format: 'der',
      type: 'pkcs8',
      passphrase
    });
  } catch {
    try {
      privateKeyObj = createPrivateKey({
        key: keyBuffer.toString('utf8'),
        passphrase
      });
    } catch {
      throw new Error(
        'No fue posible desencriptar el archivo .key. Verifica que la contraseña de la clave privada sea correcta y corresponda a una e.firma del SAT.'
      );
    }
  }

  const privateKeyPem = privateKeyObj.export({ type: 'pkcs8', format: 'pem' }).toString();

  let rfcTitular = fallbackRfc.toUpperCase();
  let nombreTitular = fallbackNombre;
  let numeroSerieCertificado = '30001000000500003416';
  let validFrom = new Date().toISOString();
  let validTo = new Date(Date.now() + 365 * 86400_000).toISOString();
  let publicKeyForCheck: ReturnType<typeof createPublicKey> | null = null;

  try {
    const asJson: Partial<EmbeddedTestCerEnvelope> = readTestCer(cerBuffer.toString('utf8'));
    if (asJson.publicKeyDerBase64) {
      const wrapperRfc = String(asJson.rfc || '').trim().toUpperCase();
      if (wrapperRfc !== SAT_TEST_FIEL_RFC && !isTestFielAllowed()) {
        throw new Error('El archivo .cer de prueba solo se permite en entornos de pruebas (sandbox/demo).');
      }
      rfcTitular = wrapperRfc || rfcTitular;
      nombreTitular = asJson.nombre || nombreTitular;
      numeroSerieCertificado = asJson.serialNumber || '30001000000500003416';
      validFrom = asJson.validFrom || validFrom;
      validTo = asJson.validTo || validTo;
      publicKeyForCheck = createPublicKey({
        key: Buffer.from(asJson.publicKeyDerBase64, 'base64'),
        format: 'der',
        type: 'spki'
      });
    }
  } catch (wrapperErr) {
    if (wrapperErr instanceof Error && wrapperErr.message.includes('solo se permite en entornos de pruebas')) {
      throw wrapperErr;
    }
    // No es JSON de prueba
  }

  if (!publicKeyForCheck) {
    try {
      const x509 = new X509Certificate(cerBuffer);
      rfcTitular = extractRfcFromX509Subject(x509.subject, fallbackRfc);
      nombreTitular = extractNameFromX509Subject(x509.subject, fallbackNombre);
      numeroSerieCertificado = decodeSatSerialNumber(x509.serialNumber || numeroSerieCertificado);
      validFrom = new Date(x509.validFrom).toISOString();
      validTo = new Date(x509.validTo).toISOString();
      publicKeyForCheck = x509.publicKey;
    } catch {
      throw new Error(
        'El archivo .cer no tiene un formato X.509 DER válido del SAT. Sube tu certificado .cer oficial o usa el generador de e.firma de prueba.'
      );
    }
  }

  const challenge = Buffer.from(`SAT_FIEL_CHALLENGE_${rfcTitular}_${Date.now()}`, 'utf8');
  const signer = createSign('RSA-SHA1');
  signer.update(challenge);
  const signature = signer.sign(privateKeyObj);

  const derivedPublicPem = createPublicKey(privateKeyObj)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  const cerPublicPem = publicKeyForCheck.export({ type: 'spki', format: 'pem' }).toString();

  if (derivedPublicPem !== cerPublicPem || signature.length === 0) {
    throw new Error(
      'La clave privada (.key) NO corresponde matemáticamente al certificado (.cer) proporcionado.'
    );
  }

  const isExpired = new Date(validTo).getTime() < Date.now();

  return {
    rfcTitular,
    nombreTitular,
    numeroSerieCertificado,
    validFrom,
    validTo,
    isExpired,
    sha1Fingerprint,
    certificateBase64: cerBuffer.toString('base64'),
    privateKeyPem
  };
}

export function buildSatSolicitaDescargaSoapXml(params: SatDownloadRequest) {
  return buildSignedDownload(params, {
    rfc: escapeXmlAttr(params.rfcSolicitante.toUpperCase()),
    fechaFinalIso: escapeXmlAttr(params.fechaFinal) + 'T23:59:59',
    fechaInicialIso: escapeXmlAttr(params.fechaInicial) + 'T00:00:00',
    estadoComprobante: 'Vigente',
    format: 'CFDI'
  });
}
