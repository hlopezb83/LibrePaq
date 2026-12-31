import type { FielCredentialStatus } from './types/sat-fiel.types';

export function emptyFielStatus(companyId: string): FielCredentialStatus {
  return {
    companyId,
    hasCredentials: false,
    rfcTitular: null,
    nombreTitular: null,
    numeroSerieCertificado: null,
    validFrom: null,
    validTo: null,
    isExpired: false,
    sha1Fingerprint: null,
    certificateBase64: null,
    updatedAt: null
  };
}
