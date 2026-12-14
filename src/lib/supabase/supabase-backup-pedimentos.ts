import { readRows, readRowId } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkArray } from './supabase-pagination';
import { isMissingTableError } from './supabase-backup-optional-types';

const TABLE = 'poliza_pedimentos';

type PedimentoRow = Record<string, unknown>;

/**
 * Exporta las filas crudas (snake_case) de `poliza_pedimentos` asociadas a las pólizas dadas.
 * Si la tabla no existe en el proyecto Supabase devuelve `[]` (esquema opcional).
 */
export async function exportPolizaPedimentos(
  client: SupabaseClient,
  polizaIds: readonly string[]
): Promise<PedimentoRow[]> {
  const rows: PedimentoRow[] = [];
  for (const chunk of chunkArray([...polizaIds], 150)) {
    const { data, error } = await client.from(TABLE).select('*').in('poliza_id', chunk);
    if (error) {
      if (isMissingTableError(error)) return [];
      throw new Error(`[Export ${TABLE}] ${error.message}`);
    }
    const page = readRows(data ?? []);
    if (page.some(row => !chunk.includes(readRowId(row.poliza_id)))) throw Error('El pedimento pertenece a otra póliza.');
    rows.push(...page);
  }
  return rows;
}

/** Elimina los pedimentos de las pólizas de la empresa (ruta fallback sin RPC atómico). */
export async function clearPolizaPedimentos(client: SupabaseClient, companyId: string): Promise<void> {
  const ids: string[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await client
      .from('polizas')
      .select('id')
      .eq('company_id', companyId)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`[Clear ${TABLE}] ${error.message}`);
    const page = readRows(data ?? [], companyId);
    ids.push(...page.map((r) => readRowId(r.id)));
    if (page.length < pageSize) break;
    from += pageSize;
  }
  for (const chunk of chunkArray(ids, 150)) {
    const { error } = await client.from(TABLE).delete().in('poliza_id', chunk);
    if (error) {
      if (isMissingTableError(error)) return;
      throw new Error(`[Clear ${TABLE}] ${error.message}`);
    }
  }
}

/** Restaura pedimentos (ruta fallback): solo filas cuya póliza pertenece al respaldo; RLS valida el resto. */
export async function restorePolizaPedimentos(
  client: SupabaseClient,
  rows: PedimentoRow[] | undefined,
  polizaIds: readonly string[]
): Promise<void> {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const allowed = new Set(polizaIds);
  const valid = rows.filter((r) => typeof r.poliza_id === 'string' && allowed.has(r.poliza_id));
  for (const chunk of chunkArray(valid, 100)) {
    const { error } = await client.from(TABLE).upsert(chunk);
    if (error) {
      if (isMissingTableError(error)) return;
      throw new Error(`[Restore ${TABLE}] Error: ${error.message}`);
    }
  }
}
