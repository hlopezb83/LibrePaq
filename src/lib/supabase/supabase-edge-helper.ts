import { supabase } from '../supabase';
import type { AdminPaginatedResponse } from '../../shared/admin-types';

/** Indica si un mensaje de error corresponde a una denegación de permisos o sesión. */
function isForbiddenMsg(msg?: string): boolean {
  const upper = String(msg || '').toUpperCase();
  return upper.includes('FORBIDDEN') || upper.includes('UNAUTHORIZED');
}

type EdgeResult<T> = {
  data: T | null;
  error: { message?: string; context?: Response } | null;
};

export async function readEdgeResult<T>(fnName: string, { data, error }: EdgeResult<T>): Promise<T | null> {
  if (error) {
    let msg = error.message || `Error en Edge Function ${fnName}`;
    try {
      const json = (await error.context?.json()) as { error?: string } | undefined;
      if (json?.error) msg = json.error;
    } catch { /* conserva el mensaje si la respuesta no contiene JSON */ }
    throw new Error(msg);
  }
  if (data && typeof data === 'object' && 'error' in data && data.error && !('ok' in data && data.ok)) {
    throw new Error(String(data.error));
  }
  return data;
}

/** Sólo administración permite respaldo cuando la función no está disponible. */
export async function invokeAdminEdge<T>(
  fnName: string,
  body: Record<string, unknown>
): Promise<{ data: T | null; unavailable: boolean }> {
  if (!supabase) throw new Error('Supabase no disponible');
  const result: EdgeResult<T> = await supabase.functions.invoke<T>(fnName, { body });
  if (result.error) {
    const status = result.error.context?.status;
    if (!status || status === 404 || status === 502 || status === 503) return { data: null, unavailable: true };
  }
  return { data: (await readEdgeResult(fnName, result)) ?? null, unavailable: false };
}

export type AdminPaginatedRpcName =
  | 'admin_list_audit_logs_paginated'
  | 'admin_list_companies_paginated'
  | 'admin_list_users_paginated';

/** Ejecuta un RPC paginado propagando errores de autorización y devolviendo null en fallback. */
export async function callPaginatedRpc<T>(
  fnName: AdminPaginatedRpcName,
  params: Record<string, unknown>
): Promise<AdminPaginatedResponse<T> | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc(fnName, params);
  if (!error && data && typeof data === 'object') return data as AdminPaginatedResponse<T>;
  if (error && isForbiddenMsg(error.message)) throw new Error(error.message);
  return null;
}

/** Pagina en memoria una colección como respaldo cuando el RPC no está disponible. */
export function paginateSlice<T>(items: T[], page: number, pageSize: number): AdminPaginatedResponse<T> {
  const safeSize = Math.min(100, Math.max(1, pageSize));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * safeSize;
  return { items: items.slice(start, start + safeSize), total, page: safePage, pageSize: safeSize, totalPages };
}
