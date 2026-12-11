import { isSupabaseConfigured, supabase } from './supabase';
import { readStorageItem, writeStorageItem } from './storage';
import { normalizeWhatsAppPhone } from '../shared/phone-utils';

export interface MyWhatsAppContactStatus {
  userId: string;
  whatsappPhone: string | null;
  whatsappHelpRequested: boolean;
  whatsappOptInSatAlerts: boolean;
  whatsappCapturedAt: string | null;
  whatsappPromptDismissedAt: string | null;
}

export interface SaveWhatsAppContactPayload {
  rawPhone: string;
  countryCode?: string;
  helpRequested: boolean;
  optInSatAlerts: boolean;
}

const LOCAL_CONTACT_CACHE_PREFIX = 'librepaq_whatsapp_contact_v1:';

function readCachedContact(userId: string): MyWhatsAppContactStatus | null {
  try {
    const raw = readStorageItem(`${LOCAL_CONTACT_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MyWhatsAppContactStatus>;
    return {
      userId,
      whatsappPhone: parsed.whatsappPhone ?? null,
      whatsappHelpRequested: Boolean(parsed.whatsappHelpRequested),
      whatsappOptInSatAlerts: Boolean(parsed.whatsappOptInSatAlerts),
      whatsappCapturedAt: parsed.whatsappCapturedAt ?? null,
      whatsappPromptDismissedAt: parsed.whatsappPromptDismissedAt ?? null
    };
  } catch {
    return null;
  }
}

function writeCachedContact(status: MyWhatsAppContactStatus): void {
  try {
    writeStorageItem(`${LOCAL_CONTACT_CACHE_PREFIX}${status.userId}`, JSON.stringify(status));
  } catch {
    /* ignore storage quota errors */
  }
}

/**
 * Lee el estado de captura/consentimiento WhatsApp del usuario autenticado
 * sin exponer `lib/supabase` a componentes o vistas.
 */
export async function getMyWhatsAppContactStatus(userId: string): Promise<MyWhatsAppContactStatus | null> {
  if (!userId || userId === 'demo') return null;
  const cached = readCachedContact(userId);
  if (!supabase || !isSupabaseConfigured || typeof supabase.from !== 'function') {
    return cached;
  }

  try {
    const { data, error } = await supabase
      .from('user_profiles')
      .select(
        'whatsapp_phone, whatsapp_help_requested, whatsapp_opt_in_sat_alerts, whatsapp_captured_at, whatsapp_prompt_dismissed_at'
      )
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) {
      return cached;
    }

    const row = data as {
      whatsapp_phone?: string | null;
      whatsapp_help_requested?: boolean | null;
      whatsapp_opt_in_sat_alerts?: boolean | null;
      whatsapp_captured_at?: string | null;
      whatsapp_prompt_dismissed_at?: string | null;
    };

    const resolved: MyWhatsAppContactStatus = {
      userId,
      whatsappPhone: row.whatsapp_phone ?? cached?.whatsappPhone ?? null,
      whatsappHelpRequested: Boolean(row.whatsapp_help_requested ?? cached?.whatsappHelpRequested),
      whatsappOptInSatAlerts: Boolean(row.whatsapp_opt_in_sat_alerts ?? cached?.whatsappOptInSatAlerts),
      whatsappCapturedAt: row.whatsapp_captured_at ?? cached?.whatsappCapturedAt ?? null,
      whatsappPromptDismissedAt: row.whatsapp_prompt_dismissed_at ?? cached?.whatsappPromptDismissedAt ?? null
    };
    writeCachedContact(resolved);
    return resolved;
  } catch {
    return cached;
  }
}

/**
 * Normaliza y guarda el número de WhatsApp y consentimientos del usuario actual.
 */
export async function saveMyWhatsAppContact(
  userId: string,
  payload: SaveWhatsAppContactPayload
): Promise<MyWhatsAppContactStatus> {
  const normalized = normalizeWhatsAppPhone(payload.rawPhone, payload.countryCode ?? '52');
  if (!normalized) {
    throw new Error('Ingresa un número de WhatsApp válido (10 dígitos para México).');
  }

  const nowIso = new Date().toISOString();
  const nextStatus: MyWhatsAppContactStatus = {
    userId,
    whatsappPhone: normalized,
    whatsappHelpRequested: payload.helpRequested,
    whatsappOptInSatAlerts: payload.optInSatAlerts,
    whatsappCapturedAt: nowIso,
    whatsappPromptDismissedAt: null
  };

  if (supabase && isSupabaseConfigured && typeof supabase.from === 'function') {
    const { error } = await supabase
      .from('user_profiles')
      .update({
        whatsapp_phone: normalized,
        whatsapp_help_requested: payload.helpRequested,
        whatsapp_opt_in_sat_alerts: payload.optInSatAlerts,
        whatsapp_captured_at: nowIso
      })
      .eq('id', userId);

    if (error) {
      throw new Error(error.message || 'No se pudo guardar tu WhatsApp. Intenta de nuevo.');
    }
  }

  writeCachedContact(nextStatus);
  return nextStatus;
}

/**
 * Registra que el usuario omitió el modal post-signup para no volver a mostrarlo.
 */
export async function dismissWhatsAppOnboardingPrompt(userId: string): Promise<MyWhatsAppContactStatus | null> {
  if (!userId || userId === 'demo') return null;
  const nowIso = new Date().toISOString();
  const prev = readCachedContact(userId);
  const nextStatus: MyWhatsAppContactStatus = {
    userId,
    whatsappPhone: prev?.whatsappPhone ?? null,
    whatsappHelpRequested: prev?.whatsappHelpRequested ?? false,
    whatsappOptInSatAlerts: prev?.whatsappOptInSatAlerts ?? false,
    whatsappCapturedAt: prev?.whatsappCapturedAt ?? null,
    whatsappPromptDismissedAt: nowIso
  };
  writeCachedContact(nextStatus);

  if (supabase && isSupabaseConfigured && typeof supabase.from === 'function') {
    try {
      await supabase
        .from('user_profiles')
        .update({ whatsapp_prompt_dismissed_at: nowIso })
        .eq('id', userId);
    } catch {
      /* Cache local evita repetir el modal incluso si hay microcorte de red */
    }
  }

  return nextStatus;
}
