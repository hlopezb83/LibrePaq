import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { setCsfEdgeFunctionInvoker } from '../shared/gemini-csf-extractor';

const supabaseUrl =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) ||
  (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
  'https://utrtmhdoknthuitknfro.supabase.co';

const supabaseAnonKey =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) ||
  (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_ANON_KEY) ||
  '';

/**
 * Cliente de Supabase para LibrePaq Pro.
 * Si no se ha configurado VITE_SUPABASE_ANON_KEY, opera en modo de gracia
 * permitiendo la ejecución local con SQLite sin romper la aplicación.
 */
export type TypedSupabaseClient = SupabaseClient<Database>;

export const supabase: TypedSupabaseClient | null = supabaseAnonKey
  ? createClient<Database>(supabaseUrl, supabaseAnonKey)
  : null;

if (supabase) {
  setCsfEdgeFunctionInvoker((name, opts) => supabase.functions.invoke(name, opts));
}

export const isSupabaseConfigured = Boolean(supabaseAnonKey && supabaseAnonKey.trim().length > 10);
export const librePaqMcpUrl = supabaseUrl.replace(/\/+$/, '') + '/functions/v1/mcp-librepaq';

export function isCiMockSupabaseMode(): boolean {
  const activeUrl =
    (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) ||
    supabaseUrl;
  return String(activeUrl).includes('ci-mock.supabase.co');
}

export function isCiMockRpcFallbackError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!isCiMockSupabaseMode() || !err) return false;
  return /42883|PGRST202|does not exist|Could not find the function|ENOTFOUND ci-mock\.supabase\.co/i.test(
    `${err.code ?? ''} ${err.message ?? ''}`
  );
}

export function isCloudBackendActive(): boolean {
  return (
    typeof window !== 'undefined' &&
    isSupabaseConfigured &&
    ((window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') ||
      window.location.search.includes('cloud=true'))
  );
}

export function getRequiredSupabase(): TypedSupabaseClient {
  if (!supabase) {
    throw new Error('Supabase no está configurado. Configure VITE_SUPABASE_ANON_KEY para operar en modo Cloud.');
  }
  return supabase;
}
