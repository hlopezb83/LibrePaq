import { isCloudBackendActive, isSupabaseConfigured, supabase } from '../supabase';

export { isCloudBackendActive, isSupabaseConfigured };

export function hasCloudClient(): boolean {
  return Boolean(supabase);
}

export async function hasActiveCloudSession(): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data?.session);
}

export function getAuthRecoveryClient() {
  return supabase?.auth ?? null;
}

export async function fetchCloudCfdiXmlBatch(
  ids: readonly string[]
): Promise<Array<{ id: string; xml_raw?: string | null }>> {
  if (!isCloudBackendActive() || !supabase || ids.length === 0) return [];
  const { data } = await supabase.from('cfdi_documents').select('id, xml_raw').in('id', [...ids]);
  return (data || []) as Array<{ id: string; xml_raw?: string | null }>;
}
