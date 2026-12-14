import type { FielCredentialStatus, SatAutoSyncFrequency } from '../../shared/types';
import { supabase } from '../supabase';
import { fielStatusCache } from './supabase-fiel-status';

export async function updateFielAutoSync(payload: {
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
}
