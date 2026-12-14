import { readRows } from './validated-rows';
import { getRequiredSupabase } from '../supabase';
import { computeAssetPostDepreciationUpdate, computeFixedAssetWithDepreciation, extractDepreciatedAssetCodes, hasExistingDepreciationPoliza, type CustomInpcLike } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetRecord, FixedAssetWithCalculation, Poliza } from '../../shared/types';
import { fetchAllRows } from './supabase-pagination';
import { isMissingDepEntriesTable } from './supabase-fiscal-assets-history';

export async function applySupabaseAssetPostDepreciationUpdates(
  companyId: string,
  assets: readonly (FixedAssetRecord & Partial<FixedAssetWithCalculation>)[],
  includedCodes: ReadonlySet<string>,
  periodCtx: {
    ejercicio: number;
    periodo: number;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  },
  polizaId?: string | null,
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): Promise<void> {
  const sb = getRequiredSupabase();
  const appliedPrev: Array<{ id: string; mesesDepreciadosPrevios: number; estatus: FixedAssetRecord['estatus'] }> = [];
  const insertedEntryAssetIds: string[] = [];

  try {
    for (const asset of assets) {
      if (!includedCodes.has(asset.codigo)) continue;
      const nextUpdate = computeAssetPostDepreciationUpdate(asset, periodCtx);
      if (!nextUpdate) continue;

      const { error } = await sb
        .from('fixed_assets')
        .update({ meses_depreciados_previos: nextUpdate.mesesDepreciadosPrevios, estatus: nextUpdate.estatus })
        .eq('id', asset.id)
        .eq('company_id', companyId);
      if (error) throw new Error(error.message);

      appliedPrev.push({ id: asset.id, mesesDepreciadosPrevios: asset.mesesDepreciadosPrevios, estatus: asset.estatus });

      const calc =
        asset.depreciacionMensualContable !== undefined &&
        asset.depreciacionMensualFiscalActualizada !== undefined &&
        asset.factorActualizacionInpc !== undefined
          ? asset
          : computeFixedAssetWithDepreciation(asset, periodCtx, customInpcEntries);
      const entriesTable = sb.from('fixed_asset_depreciation_entries');
      if ('upsert' in entriesTable && typeof entriesTable.upsert === 'function') {
        const { error: entryErr } = await entriesTable.upsert(
          {
            id: `fade_${asset.id}_${periodCtx.ejercicio}_${periodCtx.periodo}`,
            company_id: companyId,
            asset_id: asset.id,
            ejercicio: periodCtx.ejercicio,
            periodo: periodCtx.periodo,
            dep_contable: calc.depreciacionMensualContable ?? 0,
            dep_fiscal_actualizada: calc.depreciacionMensualFiscalActualizada ?? 0,
            factor_inpc: calc.factorActualizacionInpc ?? 1,
            poliza_id: polizaId ?? null
          },
          { onConflict: 'asset_id,ejercicio,periodo' }
        );
        if (entryErr) {
          if (!isMissingDepEntriesTable(entryErr)) throw new Error(entryErr.message);
        } else {
          insertedEntryAssetIds.push(asset.id);
        }
      }
    }
  } catch (err) {
    if (insertedEntryAssetIds.length > 0) {
      await sb
        .from('fixed_asset_depreciation_entries')
        .delete()
        .eq('company_id', companyId)
        .eq('ejercicio', periodCtx.ejercicio)
        .eq('periodo', periodCtx.periodo)
        .in('asset_id', insertedEntryAssetIds);
    }
    for (const prev of appliedPrev) {
      await sb
        .from('fixed_assets')
        .update({ meses_depreciados_previos: prev.mesesDepreciadosPrevios, estatus: prev.estatus })
        .eq('id', prev.id)
        .eq('company_id', companyId);
    }
    throw err;
  }
}

export async function revertSupabaseDepreciationForPoliza(
  companyId: string,
  poliza: Pick<Poliza, 'concepto' | 'origin' | 'movements'> & { id?: string }
): Promise<void> {
  const sb = getRequiredSupabase();
  if (poliza.id) {
    const { error: delEntryErr } = await sb
      .from('fixed_asset_depreciation_entries')
      .delete()
      .eq('company_id', companyId)
      .eq('poliza_id', poliza.id);
    if (delEntryErr && !isMissingDepEntriesTable(delEntryErr)) {
      throw new Error(delEntryErr.message);
    }
  }
  if (!hasExistingDepreciationPoliza([poliza])) return;
  const codes = extractDepreciatedAssetCodes([poliza]);
  if (codes.size === 0) return;

  const rows = await fetchAllRows(async (from, to) =>
    sb
      .from('fixed_assets')
      .select('id, codigo, meses_depreciados_previos, estatus')
      .eq('company_id', companyId)
      .order('id', { ascending: true })
      .range(from, to)
  );

  for (const r of readRows(rows)) {
    const codigo = String(r.codigo || '');
    if (!codes.has(codigo)) continue;
    const prevMonths = Math.max(0, Math.floor(Number(r.meses_depreciados_previos || 0)) - 1);
    const curStatus = String(r.estatus || 'ACTIVO');
    const nextStatus = curStatus === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : curStatus;

    const { error } = await sb
      .from('fixed_assets')
      .update({
        meses_depreciados_previos: prevMonths,
        estatus: nextStatus
      })
      .eq('id', String(r.id))
      .eq('company_id', companyId);
    if (error) throw new Error(error.message);
  }
}
