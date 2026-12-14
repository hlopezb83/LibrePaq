import { getRequiredSupabase, supabase } from '../supabase';
import { fetchAllRows } from './supabase-pagination';
import { supabasePolizas } from './supabase-polizas';
import { computeFixedAssetWithDepreciation } from '../../shared/accounting-engine';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';
import { fetchSupabaseDepreciationHistoryMap } from './supabase-fiscal-assets-dep';
import type { FixedAssetsResponse, PeriodLock, ThirdPartyRecord } from '../../shared/types';
import { computeFixedAssetsTotals } from '../../shared/engine/fixed-assets-totals';
import { fetchPeriodLockRecord, fetchSupabaseCustomInpcEntries, mapSupabaseFixedAsset, mapSupabaseThirdParty, saveThirdPartyWithClient, upsertPeriodLockRecord } from './supabase-fiscal-assets-helpers';

export const periodLocks = {
  getPeriodLock: (companyId: string, year?: number, period?: number): Promise<PeriodLock> =>
    fetchPeriodLockRecord(companyId, year, period),

  setPeriodLock: (payload: {
    companyId: string;
    ejercicio: number;
    periodo: number;
    isLocked: boolean;
    notes?: string;
  }): Promise<PeriodLock> => upsertPeriodLockRecord(payload),
};

export const assetQueries = {
  async getThirdParties(companyId: string): Promise<ThirdPartyRecord[]> {
    if (!supabase) return [];
    const data = await fetchAllRows(async (from, to) =>
      getRequiredSupabase()
        .from('third_parties')
        .select('*')
        .eq('company_id', companyId)
        .order('rfc', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return data.map((t: Record<string, unknown>) => mapSupabaseThirdParty(t));
  },

  async saveThirdParty(payload: Omit<ThirdPartyRecord, 'id' | 'updatedAt'> & { id?: string | null }): Promise<ThirdPartyRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    return saveThirdPartyWithClient(supabase, payload);
  },

  async deleteThirdParty(companyId: string, thirdPartyId: string): Promise<{ deleted: boolean }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { error } = await supabase
      .from('third_parties')
      .delete()
      .eq('id', thirdPartyId)
      .eq('company_id', companyId);
    if (error) throw new Error(error.message);
    return { deleted: true };
  },

  async getFixedAssets(
    companyId: string,
    targetYear?: number,
    targetPeriod?: number
  ): Promise<FixedAssetsResponse> {
    const emptyTotals = {
      totalMoi: 0,
      totalDepreciacionMensualContable: 0,
      totalDepreciacionMensualFiscal: 0,
      totalDepreciacionAcumulada: 0,
      totalValorNetoEnLibros: 0
    };
    if (!supabase) return { assets: [], totals: emptyTotals };

    let effYear = targetYear;
    let effPeriod = targetPeriod;
    if (!effYear || !effPeriod) {
      const { data: comp } = await supabase
        .from('companies')
        .select('current_year, current_period')
        .eq('id', companyId)
        .maybeSingle();
      effYear = effYear || Number(comp?.current_year) || 2026;
      effPeriod = effPeriod || Number(comp?.current_period) || 10;
    }

    const data = await fetchAllRows(async (from, to) =>
      getRequiredSupabase()
        .from('fixed_assets')
        .select('*')
        .eq('company_id', companyId)
        .order('fecha_adquisicion', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );

    const rawAssets = data.map((f: Record<string, unknown>) => mapSupabaseFixedAsset(f));
    const [periodPolizas, customInpcEntries, history] = await Promise.all([
      supabasePolizas.getPolizas(companyId, effYear, effPeriod),
      fetchSupabaseCustomInpcEntries(companyId),
      fetchSupabaseDepreciationHistoryMap(companyId, rawAssets, effYear, effPeriod)
    ]);
    const hasPol = hasExistingDepreciationPoliza(periodPolizas);
    const codeSet = hasPol ? extractDepreciatedAssetCodes(periodPolizas) : new Set<string>();
    for (const a of rawAssets) {
      if (history.depreciatedAssetIdsInPeriod.has(a.id)) codeSet.add(a.codigo);
    }
    const alreadyDepreciatedThisPeriod = hasPol || history.depreciatedAssetIdsInPeriod.size > 0;
    const periodCtx = {
      ejercicio: effYear,
      periodo: effPeriod,
      alreadyDepreciatedThisPeriod,
      depreciatedAssetCodes: alreadyDepreciatedThisPeriod ? codeSet : undefined,
      mesesDepreciadosAlCorteByAssetId: history.mesesAlCorteByAssetId
    };
    const assets = rawAssets.map((a) => computeFixedAssetWithDepreciation(a, periodCtx, customInpcEntries));

    return {
      assets,
      totals: computeFixedAssetsTotals(assets)
    };
  },
};
