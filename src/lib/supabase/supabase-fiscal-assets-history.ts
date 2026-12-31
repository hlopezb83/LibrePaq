import { assetHistory } from './query-contracts';
import { getRequiredSupabase } from '../supabase';
import { depreciationHistory, type DepreciatingAssets, type DepreciationHistoryLookup, type DepreciationPeriod }
  from '../../shared/engine/fixed-assets-register';
import { fetchAllRows } from './supabase-pagination';

export const isMissingDepEntriesTable = (err: { code?: string; message?: string } | null): boolean =>
  Boolean(err && /42P01|PGRST205|does not exist|Could not find the table/i.test(`${err.code ?? ''} ${err.message ?? ''}`));

export async function fetchSupabaseDepreciationHistoryMap(
  companyId: string,
  assets: DepreciatingAssets,
  ejercicio: number,
  periodo: number
): Promise<DepreciationHistoryLookup> {
  const sb = getRequiredSupabase();
  let data: DepreciationPeriod[];
  try {
    data = assetHistory.parse(await fetchAllRows(async (from, to) =>
      sb
        .from('fixed_asset_depreciation_entries')
        .select('asset_id, ejercicio, periodo')
        .eq('company_id', companyId)
        .order('id', { ascending: true })
        .range(from, to)
    ));
  } catch (err) {
    const errObj = err instanceof Error ? { message: err.message } : null;
    if (!isMissingDepEntriesTable(errObj)) throw err;
    data = [];
  }
  return depreciationHistory(assets, data, ejercicio, periodo);
}
