import { assetHistory } from './query-contracts';
import { getRequiredSupabase } from '../supabase';
import { resolveMesesDepreciadosAlCorte } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetRecord } from '../../shared/types';
import { fetchAllRows } from './supabase-pagination';

export const isMissingDepEntriesTable = (err: { code?: string; message?: string } | null): boolean =>
  Boolean(err && /42P01|PGRST205|does not exist|Could not find the table/i.test(`${err.code ?? ''} ${err.message ?? ''}`));

export async function fetchSupabaseDepreciationHistoryMap(
  companyId: string,
  assets: ReadonlyArray<Pick<FixedAssetRecord, 'id' | 'mesesDepreciadosPrevios'>>,
  ejercicio: number,
  periodo: number
): Promise<{ mesesAlCorteByAssetId: Map<string, number>; depreciatedAssetIdsInPeriod: Set<string> }> {
  const sb = getRequiredSupabase();
  const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  let data: Array<{ asset_id: string; ejercicio: number; periodo: number }> = [];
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
    const mesesAlCorteByAssetId = new Map(assets.map((a) => [a.id, Math.max(0, Math.floor(a.mesesDepreciadosPrevios))]));
    return { mesesAlCorteByAssetId, depreciatedAssetIdsInPeriod: new Set() };
  }

  const totalByAsset = new Map<string, number>();
  const upToCutoffByAsset = new Map<string, number>();
  const depreciatedAssetIdsInPeriod = new Set<string>();
  for (const r of data) {
    const y = Number(r.ejercicio);
    const p = Number(r.periodo);
    totalByAsset.set(r.asset_id, (totalByAsset.get(r.asset_id) ?? 0) + 1);
    if (y < ejercicio || (y === ejercicio && p <= cutoffPeriod)) {
      upToCutoffByAsset.set(r.asset_id, (upToCutoffByAsset.get(r.asset_id) ?? 0) + 1);
    }
    if (y === ejercicio && p === periodo) depreciatedAssetIdsInPeriod.add(r.asset_id);
  }
  const mesesAlCorteByAssetId = new Map<string, number>();
  for (const a of assets) {
    mesesAlCorteByAssetId.set(
      a.id,
      resolveMesesDepreciadosAlCorte(a.mesesDepreciadosPrevios, upToCutoffByAsset.get(a.id) ?? 0, totalByAsset.get(a.id) ?? 0)
    );
  }
  return { mesesAlCorteByAssetId, depreciatedAssetIdsInPeriod };
}
