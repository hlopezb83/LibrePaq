import { parseSatCertificate } from '../../shared/sat-certificate-parser';
import type {
  CfdiDocument,
  FielCredentialStatus,
  SatAutoSyncFrequency,
  SatDownloadRequestRecord
} from '../../shared/types';
import { supabase } from '../supabase';
import { supabaseSoapDownload } from './supabase-soap-download';

const LEGACY_STORAGE_FIEL_PREFIX = 'librepaq_fiel_credentials_';
const fielStatusCache = new Map<string, FielCredentialStatus>();

export function purgeLegacyFielLocalStorage(): void {
  try {
    const storage =
      typeof localStorage !== 'undefined'
        ? localStorage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!storage) return;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key && key.startsWith(LEGACY_STORAGE_FIEL_PREFIX)) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearFielStatusCache(): void {
  fielStatusCache.clear();
}

purgeLegacyFielLocalStorage();

async function isDemoFielCompany(companyId: string): Promise<boolean> {
  if (companyId.includes('demo') || companyId.startsWith('sandbox_')) return true;
  if (!supabase) return false;
  try {
    const { data: comp } = await supabase
      .from('companies')
      .select('rfc, name')
      .eq('id', companyId)
      .maybeSingle();
    return Boolean(
      comp && (String(comp.name || '').startsWith('[DEMO]') || String(comp.rfc || '').toUpperCase() === 'CEJ2106158A0')
    );
  } catch {
    return false;
  }
}

export const supabaseFielAndSoap = {
  async getFielStatus(companyId: string): Promise<FielCredentialStatus> {
    purgeLegacyFielLocalStorage();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('fiel_credentials')
          .select('company_id, rfc_titular, nombre_titular, numero_serie, valid_from, valid_to, sha1_fingerprint, cer_base64, updated_at, has_private_key, auto_sync_enabled, auto_sync_frequency, last_auto_sync_end_date, last_auto_sync_at, next_auto_sync_at, auto_sync_consecutive_errors, auto_sync_paused_reason')
          .eq('company_id', companyId)
          .maybeSingle();

        if (!error && data) {
          const validTo = data.valid_to || new Date().toISOString();
          const s: FielCredentialStatus = {
            companyId: data.company_id,
            hasCredentials: true,
            hasPrivateKey: data.has_private_key ?? true,
            rfcTitular: data.rfc_titular,
            nombreTitular: data.nombre_titular,
            numeroSerieCertificado: data.numero_serie,
            validFrom: data.valid_from,
            validTo,
            isExpired: new Date(validTo).getTime() < Date.now(),
            sha1Fingerprint: data.sha1_fingerprint,
            certificateBase64: data.cer_base64,
            updatedAt: data.updated_at,
            autoSyncEnabled: Boolean(data.auto_sync_enabled),
            autoSyncFrequency: (data.auto_sync_frequency as SatAutoSyncFrequency) || 'WEEKLY',
            lastAutoSyncEndDate: data.last_auto_sync_end_date ?? null,
            lastAutoSyncAt: data.last_auto_sync_at ?? null,
            nextAutoSyncAt: data.next_auto_sync_at ?? null,
            autoSyncConsecutiveErrors: Number(data.auto_sync_consecutive_errors) || 0,
            autoSyncPausedReason: data.auto_sync_paused_reason ?? null
          };
          fielStatusCache.set(companyId, s);
          return s;
        }
      } catch {
        // Fallback a caché en memoria
      }
    }

    const cached = fielStatusCache.get(companyId);
    if (cached) {
      return cached;
    }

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
  },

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

  async updateFielAutoSync(payload: {
    companyId: string;
    enabled: boolean;
    frequency: SatAutoSyncFrequency;
  }): Promise<Partial<FielCredentialStatus>> {
    if (!supabase) throw new Error('Configuración automática disponible solo en modo Cloud.');
    const { data, error } = await supabase.functions.invoke<{
      ok: boolean;
      error?: string;
      autoSyncEnabled?: boolean;
      autoSyncFrequency?: SatAutoSyncFrequency;
      lastAutoSyncEndDate?: string | null;
      lastAutoSyncAt?: string | null;
      nextAutoSyncAt?: string | null;
      autoSyncConsecutiveErrors?: number;
      autoSyncPausedReason?: string | null;
    }>('sat-soap-sync', {
      body: {
        action: 'update-auto-sync',
        companyId: payload.companyId,
        autoSyncEnabled: payload.enabled,
        autoSyncFrequency: payload.frequency
      }
    });
    if (error) {
      let msg = error.message;
      try {
        const json = await (error as { context?: Response }).context?.json();
        if (json?.error) msg = json.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!data?.ok) throw new Error(data?.error || 'No se pudo actualizar la descarga automática.');
    fielStatusCache.delete(payload.companyId);
    return {
      autoSyncEnabled: data.autoSyncEnabled,
      autoSyncFrequency: data.autoSyncFrequency,
      lastAutoSyncEndDate: data.lastAutoSyncEndDate,
      lastAutoSyncAt: data.lastAutoSyncAt,
      nextAutoSyncAt: data.nextAutoSyncAt,
      autoSyncConsecutiveErrors: data.autoSyncConsecutiveErrors,
      autoSyncPausedReason: data.autoSyncPausedReason
    };
  },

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

  executeSatSoapDownload(payload: {
    companyId: string;
    tipoSolicitud: 'EMITIDOS' | 'RECIBIDOS';
    fechaInicial: string;
    fechaFinal: string;
    modoEjecucion?: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
    isDemoCompany?: boolean;
  }): Promise<{
    requestRecord: SatDownloadRequestRecord;
    downloadedCfdis: CfdiDocument[];
  }> {
    return supabaseSoapDownload.executeSatSoapDownload(payload);
  },

  verifyPendingSatRequests(companyId: string) {
    return supabaseSoapDownload.verifyPendingSatRequests(companyId);
  }
};
