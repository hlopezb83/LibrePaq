import { getRequiredSupabase } from '../supabase';
import { fetchAllRows } from '../supabase/supabase-pagination';
import { bankCatalog } from './bancos';
import type { Mapping } from './types';

export async function leerEquivalencias(company: string, signal: AbortSignal) {
  const status = await bankCatalog(company, signal);
  if (!status.authorized || !status.connected || !status.receivedAt || status.suspended) return null;
  const mappings = await fetchAllRows<Mapping>((from, to) =>
    getRequiredSupabase().from('lc_mappings').select('company_id,key,account_id,segment_id')
      .eq('company_id', company).like('key', 'bank:%').order('key').range(from, to).abortSignal(signal));
  return { status, mappings };
}
