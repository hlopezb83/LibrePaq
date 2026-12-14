import { getRequiredSupabase, isCloudBackendActive } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { isSandboxDemoCompany } from '../sandbox-demo-constants';
import type { Company } from '../../shared/types';
import { canOpenLibreCarga } from './acceso';

export function bridgeAvailable(company: Company | null) {
  return !!company && isCloudBackendActive() && !isGuestDemoMode() && !isSandboxDemoCompany(company);
}

export function showBridge(company: Company | null, role: string | null | undefined, restricted: boolean) {
  return canOpenLibreCarga(company, role, restricted) && bridgeAvailable(company);
}

export async function setLibreCargaEnabled(companyId: string, enabled: boolean) {
  const { data, error } = await getRequiredSupabase().rpc('lc_set_enabled', {
    p_company: companyId,
    p_enabled: enabled,
  });
  if (error || data !== enabled) {
    throw new Error('No se pudo cambiar la integración. Verifica tu acceso y vuelve a intentar.');
  }
  return enabled;
}
