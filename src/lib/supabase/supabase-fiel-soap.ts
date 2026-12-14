import { parseSatCertificate } from '../../shared/sat-certificate-parser';
import type { FielCredentialStatus, SatDownloadRequestRecord } from '../../shared/types';
import { supabase } from '../supabase';
import type { ExecuteSatSoapDownloadPayload, ExecuteSatSoapDownloadResult } from '../data-client.types';
import { supabaseSoapDownload } from './supabase-soap-download';
import { fielStatusCache, purgeLegacyFielLocalStorage, isDemoFielCompany, statusReader } from './supabase-fiel-status';
export { purgeLegacyFielLocalStorage, clearFielStatusCache } from './supabase-fiel-status';
import { updateFielAutoSync } from './supabase-fiel-autosync';

purgeLegacyFielLocalStorage();

export const supabaseFielAndSoap = {
  ...statusReader,

  async saveFielCredentials(payload: {
    companyId: string;
    cerBase64?: string;
    keyBase64?: string;
    passphrase: string;
  }): Promise<FielCredentialStatus> {
    purgeLegacyFielLocalStorage();
    const isDemo = await isDemoFielCompany(payload.companyId);

    if (supabase && typeof supabase.functions?.invoke === 'function') {
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke<{
        ok: boolean;
        message?: string;
        error?: string;
        fielStatus?: FielCredentialStatus;
      }>('sat-soap-sync', {
        body: {
          action: 'store-fiel',
          companyId: payload.companyId,
          cerBase64: payload.cerBase64,
          keyBase64: payload.keyBase64,
          passphrase: payload.passphrase
        }
      });

      if (edgeError) {
        let errorMsg = edgeError.message;
        try {
          const ctxJson = await (edgeError as { context?: Response }).context?.json();
          if (ctxJson?.error) {
            errorMsg = ctxJson.error;
          }
        } catch {
          // ignore
        }
        throw new Error(errorMsg);
      }

      if (edgeData?.fielStatus) {
        const s = edgeData.fielStatus;
        fielStatusCache.set(payload.companyId, s);
        return s;
      }

      if (!isDemo) {
        throw new Error(
          edgeData?.error || 'La Edge Function sat-soap-sync no devolvió el estatus de la e.firma (FIEL).'
        );
      }
    } else if (!isDemo) {
      throw new Error('Supabase Edge Function sat-soap-sync no disponible para almacenar credenciales FIEL.');
    }

    let rfcTitular = 'XAXX010101000';
    let nombreTitular = 'Contribuyente Oficial';
    const parsed = payload.cerBase64
      ? await parseSatCertificate(payload.cerBase64, rfcTitular, nombreTitular)
      : {
          rfcTitular,
          nombreTitular,
          numeroSerie: '00001000000000000000',
          validFrom: new Date().toISOString(),
          validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
          isExpired: false,
          sha1Fingerprint: 'UNKNOWN'
        };

    const nowIso = new Date().toISOString();
    const status: FielCredentialStatus = {
      companyId: payload.companyId,
      hasCredentials: true,
      hasPrivateKey: true,
      rfcTitular: parsed.rfcTitular,
      nombreTitular: parsed.nombreTitular,
      numeroSerieCertificado: parsed.numeroSerie,
      validFrom: parsed.validFrom,
      validTo: parsed.validTo,
      isExpired: parsed.isExpired,
      sha1Fingerprint: parsed.sha1Fingerprint,
      certificateBase64: payload.cerBase64 || null,
      updatedAt: nowIso
    };

    fielStatusCache.set(payload.companyId, status);

    return status;
  },

  updateFielAutoSync,

  async generateTestFiel(
    companyId: string,
    passphrase: string = 'Contpaq2026'
  ): Promise<{
    status: FielCredentialStatus;
    generatedFiles: { cerBase64: string; keyBase64: string; passphrase: string };
  }> {
    const isAllowedDemo = await isDemoFielCompany(companyId);

    if (!isAllowedDemo) {
      throw new Error(
        'Por seguridad fiscal, no se pueden generar datos o certificados de prueba en una empresa real de producción. Carga los archivos oficiales .cer y .key de tu cliente.'
      );
    }

    const status: FielCredentialStatus = {
      companyId,
      hasCredentials: true,
      rfcTitular: 'CEJ2106158A0',
      nombreTitular: '[DEMO] Comercializadora Ejemplo S.A. de C.V.',
      numeroSerieCertificado: '20000100000050000889',
      validFrom: '2024-01-01T00:00:00.000Z',
      validTo: '2028-12-31T23:59:59.000Z',
      isExpired: false,
      sha1Fingerprint: '8F9012345678A1B2C3D4E5F60718293A4B5C6D7E',
      certificateBase64: 'MIIEPjCCAyagAwIBAgIUMzAwMDEwMDAwMDA1MDAwMDM0MTIwDQYJKoZIhvcNAQELBQAw',
      updatedAt: new Date().toISOString()
    };

    const generatedFiles = {
      cerBase64: 'MIIEPjCCAyagAwIBAgIUMzAwMDEwMDAwMDA1MDAwMDM0MTIwDQYJKoZIhvcNAQELBQAw',
      keyBase64: 'MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC4XwR+b84G3K1y90b8',
      passphrase
    };

    purgeLegacyFielLocalStorage();
    fielStatusCache.set(companyId, status);

    return { status, generatedFiles };
  },

  getSatDownloadRequests(companyId: string): Promise<SatDownloadRequestRecord[]> {
    return supabaseSoapDownload.getSatDownloadRequests(companyId);
  },

  executeSatSoapDownload(payload: ExecuteSatSoapDownloadPayload): Promise<ExecuteSatSoapDownloadResult> {
    return supabaseSoapDownload.executeSatSoapDownload(payload);
  },

  verifyPendingSatRequests(companyId: string) {
    return supabaseSoapDownload.verifyPendingSatRequests(companyId);
  }
};
