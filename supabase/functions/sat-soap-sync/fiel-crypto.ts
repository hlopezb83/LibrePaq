import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  X509Certificate
} from 'node:crypto';
import { Buffer } from 'node:buffer';

interface ForgeModule {
  util: { decode64: (b64: string) => string };
  asn1: { fromDer: (bytes: string) => unknown };
  pki: {
    decryptPrivateKeyInfo: (asn1: unknown, passphrase: string) => unknown;
    privateKeyFromAsn1: (info: unknown) => unknown;
    privateKeyToPem: (key: unknown) => string;
  };
}

function isForgeModule(mod: unknown): mod is ForgeModule {
  if (!mod || typeof mod !== 'object') return false;
  const candidate = mod as Partial<ForgeModule>;
  return Boolean(candidate.util?.decode64 && candidate.asn1?.fromDer && candidate.pki?.decryptPrivateKeyInfo);
}

async function loadOptionalForge(): Promise<ForgeModule | null> {
  try {
    // @ts-ignore: Bun/Node resolves 'node-forge'; Deno resolves 'npm:node-forge@1.4.4'
    const raw = (await import('node-forge')) as { default?: unknown };
    const candidate = raw?.default ?? raw;
    if (isForgeModule(candidate)) return candidate;
  } catch {
    try {
      // @ts-ignore: Deno resolves 'npm:node-forge@1.4.4'; tsc ignores npm: specifier
      const raw = (await import('npm:node-forge@1.4.4')) as { default?: unknown };
      const candidate = raw?.default ?? raw;
      if (isForgeModule(candidate)) return candidate;
    } catch {
      // Fallback a node:crypto createPrivateKey
    }
  }
  return null;
}

const forge: ForgeModule | null = await loadOptionalForge();

/** RFC de la e.firma de prueba/demo (envoltorio JSON LIBRE_CONTPAQ_SAT_FIEL_CER_V1). */
export const SAT_TEST_FIEL_RFC = 'CEJ2106158A0';

function readRuntimeEnv(name: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env;
  const fromDeno = denoEnv?.get?.(name);
  if (fromDeno) return fromDeno;
  if (typeof process !== 'undefined' && process.env?.[name]) return String(process.env[name]);
  return '';
}

function getFielEncryptionKeySecret(): string {
  return readRuntimeEnv('FIEL_ENCRYPTION_KEY');
}

function isTestFielAllowed(): boolean {
  return readRuntimeEnv('ALLOW_SAT_TEST_FIEL').trim().toLowerCase() === 'true';
}

async function deriveFielAesGcmKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error('FIEL_ENCRYPTION_KEY es requerida y no puede estar vacía.');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(trimmed));
  return globalThis.crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, usages);
}

export async function encryptPrivateKeyIfConfigured(pem: string): Promise<string> {
  if (!pem) {
    throw new Error('La llave privada (PEM) es requerida para cifrar.');
  }
  if (/^enc:v1:/i.test(pem)) return pem;
  const secret = getFielEncryptionKeySecret();
  if (!secret || !secret.trim()) {
    throw new Error('FIEL_ENCRYPTION_KEY es requerida para cifrar y almacenar llaves privadas de e.firma.');
  }
  const cryptoKey = await deriveFielAesGcmKey(secret, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    new TextEncoder().encode(pem)
  );
  const ivB64 = Buffer.from(iv).toString('base64');
  const ctB64 = Buffer.from(new Uint8Array(encrypted)).toString('base64');
  return `ENC:v1:${ivB64}:${ctB64}`;
}

export class FielDecryptionError extends Error {
  readonly code = 'FIEL_REAUTH_REQUIRED' as const;
  constructor(message: string) {
    super(message);
    this.name = 'FielDecryptionError';
  }
}

export async function decryptPrivateKeyIfNeeded(rawPem: string): Promise<string> {
  if (!rawPem || !/^enc:v1:/i.test(rawPem)) return rawPem;
  const secret = getFielEncryptionKeySecret();
  if (!secret || !secret.trim()) {
    throw new Error('FIEL_ENCRYPTION_KEY es requerida para desencriptar llaves privadas ENC:v1:.');
  }
  const trimmed = secret.trim();
  const parts = rawPem.split(':');
  const iv = Uint8Array.from(Buffer.from(parts[2] || '', 'base64'));
  let ciphertext: Uint8Array<ArrayBuffer>;
  if (parts.length === 5) {
    const tagBuf = Buffer.from(parts[3] || '', 'base64');
    const ctBuf = Buffer.from(parts[4] || '', 'base64');
    const combined = Buffer.concat([ctBuf, tagBuf]);
    ciphertext = new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength) as Uint8Array<ArrayBuffer>;
  } else {
    const rawBuf = Buffer.from(parts[3] || '', 'base64');
    ciphertext = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength) as Uint8Array<ArrayBuffer>;
  }

  const primaryKey = await deriveFielAesGcmKey(trimmed, ['decrypt']);
  try {
    const decrypted = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, primaryKey, ciphertext);
    return new TextDecoder().decode(decrypted);
  } catch {
    // Continuar con derivaciones legadas solo si falla SHA-256
  }

  const fallbackRawKeys: Array<Uint8Array<ArrayBuffer>> = [];
  const pushKeyBytes = (bytes: Uint8Array) => {
    if (bytes.byteLength === 32) {
      fallbackRawKeys.push(
        new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) as Uint8Array<ArrayBuffer>
      );
    }
  };
  pushKeyBytes(new TextEncoder().encode(secret.padEnd(32, '0')).slice(0, 32));
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) pushKeyBytes(Buffer.from(trimmed, 'hex'));
  pushKeyBytes(Buffer.from(trimmed, 'base64'));

  for (const rawKeyBytes of fallbackRawKeys) {
    try {
      const key = await globalThis.crypto.subtle.importKey('raw', rawKeyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
      const decrypted = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
      return new TextDecoder().decode(decrypted);
    } catch {
      // Intentar siguiente derivación de llave
    }
  }

  throw new FielDecryptionError(
    'Tu e.firma guardada fue cifrada con una versión anterior y requiere re-autorización. Vuelve a cargar tus archivos .cer, .key y contraseña en el panel de e.firma.'
  );
}

export function computeSha1Base64(content: string): string {
  return createHash('sha1').update(content, 'utf8').digest('base64');
}

export function signRsaSha1Base64(content: string, privateKeyPem: string): string {
  const signer = createSign('RSA-SHA1');
  signer.update(content, 'utf8');
  return signer.sign(privateKeyPem, 'base64');
}

export function decodeSatSerialNumber(serial: string): string {
  if (serial.length === 40 && /^3[0-9]/.test(serial)) {
    try {
      const decoded = Buffer.from(serial, 'hex').toString('ascii');
      if (/^\d{20}$/.test(decoded)) return decoded;
    } catch {
      // fallback
    }
  }
  return serial;
}

export function extractRfcAndNameFromSubject(subject: string, fallbackRfc: string, fallbackName: string): {
  rfc: string;
  name: string;
} {
  let rfc = fallbackRfc.toUpperCase();
  let name = fallbackName;

  const cnMatch = subject.match(/CN=([^,\n/]+)/i);
  if (cnMatch?.[1]) name = cnMatch[1].trim();
  const oMatch = subject.match(/O=([^,\n/]+)/i);
  if (oMatch?.[1] && (!name || name === fallbackName)) name = oMatch[1].trim();

  const x500Match = subject.match(/x500UniqueIdentifier=([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})/i);
  if (x500Match?.[1]) {
    rfc = x500Match[1].toUpperCase();
  } else {
    const generalRfcMatch = subject.match(/([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})/i);
    if (generalRfcMatch?.[1]) {
      rfc = generalRfcMatch[1].toUpperCase();
    }
  }

  return { rfc, name };
}

export interface ValidatedFielData {
  rfcTitular: string;
  nombreTitular: string;
  numeroSerie: string;
  validFrom: string;
  validTo: string;
  isExpired: boolean;
  sha1Fingerprint: string;
  privateKeyPem: string;
  certificateBase64: string;
}

export function parseAndDecryptFiel(params: {
  cerBase64: string;
  keyBase64: string;
  passphrase: string;
  fallbackRfc?: string;
  fallbackName?: string;
}): ValidatedFielData {
  const { cerBase64, keyBase64, passphrase } = params;
  if (!cerBase64?.trim()) throw new Error('Certificado (.cer) no proporcionado.');
  if (!keyBase64?.trim()) throw new Error('Llave privada (.key) no proporcionada.');
  if (!passphrase || passphrase.trim().length === 0) {
    throw new Error('Debes ingresar la contraseña de la e.firma.');
  }

  const keyBuffer = Buffer.from(keyBase64.replace(/\s+/g, ''), 'base64');
  const cerBuffer = Buffer.from(cerBase64.replace(/\s+/g, ''), 'base64');

  let privateKeyObj;
  let decryptedPem: string | null = null;
  if (forge) {
    try {
      const derBytes = forge.util.decode64(keyBase64.replace(/\s+/g, ''));
      const asn1 = forge.asn1.fromDer(derBytes);
      const privateKeyInfo = forge.pki.decryptPrivateKeyInfo(asn1, passphrase);
      if (privateKeyInfo) {
        const rsaKey = forge.pki.privateKeyFromAsn1(privateKeyInfo);
        decryptedPem = forge.pki.privateKeyToPem(rsaKey);
      }
    } catch {
      // Si forge falla, intentamos con node:crypto
    }
  }

  if (decryptedPem) {
    privateKeyObj = createPrivateKey(decryptedPem);
  } else {
    try {
      privateKeyObj = createPrivateKey({
        key: keyBuffer,
        format: 'der',
        type: 'pkcs8',
        passphrase
      });
    } catch {
      throw new Error(
        'Contraseña incorrecta: no se pudo desencriptar la llave privada (.key) del SAT. Verifica mayúsculas y caracteres especiales.'
      );
    }
  }

  const privateKeyPem = privateKeyObj.export({ type: 'pkcs8', format: 'pem' }).toString();

  let rfcTitular = params.fallbackRfc?.toUpperCase() || 'XAXX010101000';
  let nombreTitular = params.fallbackName || 'Contribuyente';
  let numeroSerie = '30001000000500003416';
  let validFrom = new Date().toISOString();
  let validTo = new Date(Date.now() + 365 * 86400_000).toISOString();
  let sha1Fingerprint = computeSha1Base64(cerBase64);
  let cerPublicPem = '';

  try {
    const asJson = JSON.parse(cerBuffer.toString('utf8'));
    if (asJson && asJson.kind === 'LIBRE_CONTPAQ_SAT_FIEL_CER_V1' && asJson.publicKeyDerBase64) {
      const wrapperRfc = String(asJson.rfc || '').trim().toUpperCase();
      if (wrapperRfc !== SAT_TEST_FIEL_RFC && !isTestFielAllowed()) {
        throw new Error('El archivo .cer de prueba solo se permite en entornos de pruebas (sandbox/demo).');
      }
      rfcTitular = wrapperRfc || rfcTitular;
      nombreTitular = asJson.nombre || nombreTitular;
      numeroSerie = asJson.serialNumber || numeroSerie;
      validFrom = asJson.validFrom || validFrom;
      validTo = asJson.validTo || validTo;
      cerPublicPem = createPublicKey({
        key: Buffer.from(asJson.publicKeyDerBase64, 'base64'),
        format: 'der',
        type: 'spki'
      }).export({ type: 'spki', format: 'pem' }).toString();
    }
  } catch (wrapperErr) {
    if (wrapperErr instanceof Error && wrapperErr.message.includes('solo se permite en entornos de pruebas')) {
      throw wrapperErr;
    }
  }

  if (!cerPublicPem) {
    try {
      const x509 = new X509Certificate(cerBuffer);
      const extracted = extractRfcAndNameFromSubject(x509.subject, rfcTitular, nombreTitular);
      rfcTitular = extracted.rfc;
      nombreTitular = extracted.name;
      numeroSerie = decodeSatSerialNumber(x509.serialNumber || '00001000000000000000');
      validFrom = new Date(x509.validFrom).toISOString();
      validTo = new Date(x509.validTo).toISOString();
      sha1Fingerprint = x509.fingerprint ? x509.fingerprint.replace(/:/g, '').toUpperCase() : sha1Fingerprint;
      cerPublicPem = x509.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    } catch {
      throw new Error('El archivo .cer no es un certificado X.509 DER válido del SAT.');
    }
  }

  const derivedPublicPem = createPublicKey(privateKeyObj).export({ type: 'spki', format: 'pem' }).toString();
  if (derivedPublicPem !== cerPublicPem) {
    throw new Error('La llave privada (.key) no corresponde al certificado (.cer) cargado.');
  }

  return {
    rfcTitular,
    nombreTitular,
    numeroSerie,
    validFrom,
    validTo,
    isExpired: new Date(validTo).getTime() < Date.now(),
    sha1Fingerprint,
    privateKeyPem,
    certificateBase64: cerBase64.replace(/\s+/g, '')
  };
}
