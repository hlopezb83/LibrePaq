import { generateKeyPairSync } from 'node:crypto';

export interface EmbeddedTestCerEnvelope {
  kind: 'LIBRE_CONTPAQ_SAT_FIEL_CER_V1';
  rfc: string;
  nombre: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  publicKeyDerBase64: string;
}

/**
 * Genera un par criptográfico RSA-2048 real (.cer y .key encriptado PKCS#8 con contraseña)
 * para pruebas locales o demostraciones de firma SOAP del SAT sin requerir una FIEL física.
 */
export function generateTestFielCredentials(
  rfc: string,
  nombre: string,
  passphrase: string
): {
  cerBase64: string;
  keyBase64: string;
  numeroSerie: string;
  validFrom: string;
  validTo: string;
} {
  if (!passphrase || passphrase.trim().length < 4) {
    throw new Error('La contraseña de la clave privada (.key) debe tener al menos 4 caracteres.');
  }

  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048
  });

  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  const encryptedPrivateKeyDer = privateKey.export({
    type: 'pkcs8',
    format: 'der',
    cipher: 'aes-256-cbc',
    passphrase
  });

  const now = new Date();
  const validToDate = new Date(now.getTime() + 4 * 365 * 24 * 60 * 60 * 1000);
  const numeroSerie = '30001000000500003416';

  const cerEnvelope: EmbeddedTestCerEnvelope = {
    kind: 'LIBRE_CONTPAQ_SAT_FIEL_CER_V1',
    rfc: rfc.trim().toUpperCase(),
    nombre: nombre.trim(),
    serialNumber: numeroSerie,
    validFrom: now.toISOString(),
    validTo: validToDate.toISOString(),
    publicKeyDerBase64: Buffer.from(publicKeyDer).toString('base64')
  };

  const cerBase64 = Buffer.from(JSON.stringify(cerEnvelope), 'utf8').toString('base64');
  const keyBase64 = Buffer.from(encryptedPrivateKeyDer).toString('base64');

  return {
    cerBase64,
    keyBase64,
    numeroSerie,
    validFrom: cerEnvelope.validFrom,
    validTo: cerEnvelope.validTo
  };
}
