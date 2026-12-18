import { supabase } from '../supabase';
import { assertSupabasePeriodOpen } from './supabase-polizas';

export const assetRemoval = {
  async deleteFixedAsset(assetId: string): Promise<{ deleted: boolean }> {
    if (!supabase) return { deleted: false };
    const { data: existing, error: fetchErr } = await supabase
      .from('fixed_assets').select('company_id,baja_poliza_id').eq('id', assetId).maybeSingle();
    if (fetchErr) throw new Error(fetchErr.message);
    if (!existing) return { deleted: false };
    if (existing.baja_poliza_id) throw new Error('Revierte la póliza de baja antes de eliminar el activo fijo.');

    const companyId = String(existing.company_id);
    const { data: comp } = await supabase
      .from('companies')
      .select('current_year, current_period')
      .eq('id', companyId)
      .maybeSingle();
    const activeYear = Number(comp?.current_year) || 2026;
    const activePeriod = Number(comp?.current_period) || 10;
    await assertSupabasePeriodOpen(companyId, activeYear, activePeriod);
    const { error } = await supabase.from('fixed_assets').delete().eq('id', assetId).eq('company_id', companyId);
    if (error) throw new Error(error.message);
    return { deleted: true };
  },
};
