import { readRows } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UpsertRow } from './supabase-restore-documents';
import { chunkArray } from './supabase-pagination';

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export async function fetchOptionalTableRows(
  client: SupabaseClient,
  table: string,
  companyId: string,
  orderColumns: readonly string[] = ['id']
): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    let query = client.from(table).select('*').eq('company_id', companyId);
    for (const col of orderColumns) {
      query = query.order(col);
    }
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) {
      if (isMissingTableError(error)) return [];
      throw new Error(`[Export ${table}] ${error.message}`);
    }
    if (!data || data.length === 0) break;
    rows.push(...readRows(data, companyId));
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

export async function upsertOptionalChunks(
  client: SupabaseClient,
  table: string,
  rows: UpsertRow[],
  onConflict: string
): Promise<void> {
  for (const chunk of chunkArray(rows, 100)) {
    const { error } = await client.from(table).upsert(chunk, { onConflict });
    if (error) {
      if (isMissingTableError(error)) return;
      throw new Error(`[Restore ${table}] Error: ${error.message}`);
    }
  }
}
