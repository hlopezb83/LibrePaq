import { getRequiredSupabase } from '../supabase';
import { fetchAllRows } from '../supabase/supabase-pagination';
import { fetchCompanyAccountsForPoliza } from '../supabase/supabase-cfdi-poliza-helpers';
import { mapSupabaseThirdParty } from '../supabase/supabase-fiscal-assets-helpers';
import type { BusinessSegment } from '../../shared/types';
import type { Mapping } from './types';

export async function mappingOptions(company: string, db = getRequiredSupabase()) {
  const keys = await fetchAllRows<{ key: string }>((from, to) =>
    db.from('lc_mapping_options').select('key').eq('company_id', company).order('key').range(from, to)
  );
  return keys.map((row) => row.key);
}
export async function catalog(company: string, db = getRequiredSupabase()) {
  const [accounts, mappings, sg, tp] = await Promise.all([
    fetchCompanyAccountsForPoliza(company, db),
    fetchAllRows<Mapping>((from, to) =>
      db.from('lc_mappings').select('company_id,key,account_id,segment_id').eq('company_id', company).order(
        'key',
      ).range(from, to)
    ),
    fetchAllRows((from, to) =>
      db.from('business_segments').select('id,code,name,is_active').eq('company_id', company).order('id')
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      db.from('third_parties').select('*').eq('company_id', company).order('id').range(from, to)
    ),
  ]);
  const segments: BusinessSegment[] = sg.map((s) => ({
    companyId: company,
    id: String(s.id),
    code: String(s.code),
    name: String(s.name),
    isActive: !!s.is_active,
  }));
  return { accounts, mappings, segments, parties: tp.map(mapSupabaseThirdParty) };
}
export async function saveMapping(m: Mapping) {
  const db = getRequiredSupabase();
  const { error } =
    await (m.account_id || m.segment_id
      ? db.from('lc_mappings').upsert(m, { onConflict: 'company_id,key' })
      : db.from('lc_mappings').delete().eq('company_id', m.company_id).eq('key', m.key));
  if (error) throw Error(error.message);
}
