import { isCloudBackendActive, isSupabaseConfigured, supabase } from './supabase';

export { isCloudBackendActive, isSupabaseConfigured };

/** Indica si el cliente de autenticación/sesión Supabase está inicializado. */
export function hasCloudClient(): boolean {
  return Boolean(supabase);
}

/** Verifica de forma segura si existe una sesión activa en Supabase Auth. */
export async function hasActiveCloudSession(): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data?.session);
}

/** Expone únicamente el subcliente `auth` para vistas de recuperación de contraseña. */
export function getAuthRecoveryClient() {
  return supabase?.auth ?? null;
}
