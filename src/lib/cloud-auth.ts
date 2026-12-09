import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './supabase';
import { clearFielStatusCache, purgeLegacyFielLocalStorage } from './supabase/supabase-fiel-soap';
import { resolveClientDespachoName } from './supabase/supabase-segments-templates';

export type CloudAuthUser = User;
export type CloudAuthSession = Session;

export const isCloudAuthConfigured = isSupabaseConfigured;

export interface CloudUserAccessRow {
  status?: string | null;
  platform_role?: string | null;
  is_superadmin?: boolean | null;
}

export function isCloudAuthClientAvailable(): boolean {
  return Boolean(supabase && isSupabaseConfigured);
}

export async function fetchCloudUserAccessRow(userId: string): Promise<CloudUserAccessRow | null> {
  if (!supabase || !isSupabaseConfigured || typeof supabase.from !== 'function') {
    return null;
  }
  const { data, error } = await supabase
    .from('user_profiles')
    .select('status, platform_role, is_superadmin')
    .eq('id', userId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { status?: unknown; platform_role?: unknown; is_superadmin?: unknown };
  return {
    status: row.status == null ? null : String(row.status),
    platform_role: row.platform_role == null ? null : String(row.platform_role),
    is_superadmin: Boolean(row.is_superadmin)
  };
}

export async function getCloudAuthSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export function subscribeCloudAuthStateChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): { unsubscribe: () => void } {
  if (!supabase) {
    return { unsubscribe: () => undefined };
  }
  const {
    data: { subscription }
  } = supabase.auth.onAuthStateChange(callback);
  return subscription;
}

export async function signInCloudWithEmail(
  email: string,
  password: string
): Promise<{ error: Error | null }> {
  if (!supabase) return { error: new Error('Supabase no está configurado') };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return { error };
}

export async function signUpCloudWithEmail(
  email: string,
  password: string,
  fullName?: string
): Promise<{ error: Error | null; data?: { user: User | null; session?: Session | null } }> {
  if (!supabase) return { error: new Error('Supabase no está configurado') };
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${window.location.origin}/`,
      data: { full_name: fullName || email.split('@')[0] }
    }
  });
  return { data, error };
}

export async function signInCloudWithGoogle(): Promise<{ error: Error | null }> {
  if (!supabase) return { error: new Error('Supabase no está configurado') };
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin }
  });
  return { error };
}

export async function signOutCloudSession(options?: { onlyIfSessionExists?: boolean }): Promise<void> {
  if (!supabase) return;
  if (options?.onlyIfSessionExists) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
  }
  await supabase.auth.signOut();
}

export async function resetCloudPasswordForEmail(email: string): Promise<{ error: Error | null }> {
  if (!supabase) return { error: new Error('Supabase no está configurado') };
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`
  });
  return { error };
}

export function clearCloudFielClientState(): void {
  purgeLegacyFielLocalStorage();
  clearFielStatusCache();
}

export async function resolveCloudClientDespachoName(company: {
  id: string;
  organizationId?: string | null;
}): Promise<string | null> {
  return resolveClientDespachoName(company);
}
