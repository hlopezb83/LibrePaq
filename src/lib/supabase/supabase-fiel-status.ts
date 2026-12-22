import type { FielCredentialStatus, SatAutoSyncFrequency } from '../../shared/types';
import { supabase } from '../supabase';

const LEGACY_STORAGE_FIEL_PREFIX = 'librepaq_fiel_credentials_';

export const fielStatusCache = new Map<string, FielCredentialStatus>();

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

export async function isDemoFielCompany(companyId: string): Promise<boolean> {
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

export const statusReader = {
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
          fielStatusCache.delete(companyId);
          return s;
        }
      } catch {
        // La ausencia de acceso nunca permite reutilizar un certificado consultado anteriormente.
      }
    }

    // Solo generateTestFiel deposita aquí un ejemplo local. Las lecturas remotas no se almacenan.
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
};
