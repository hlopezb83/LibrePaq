import { getRequiredSupabase } from '../supabase';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';

export interface DeletedPolizaSnapshot {
  companyId: string;
  polizaId: string;
  concepto: string;
  origin: string | null;
  referencias: string[];
}

const isMissingDepEntriesTable = (err: { code?: string; message?: string } | null): boolean =>
  Boolean(err && /42P01|PGRST205|does not exist|Could not find the table/i.test(`${err.code ?? ''} ${err.message ?? ''}`));

/** Captura concepto/origen/referencias ANTES de borrar la póliza (los movimientos se pierden en cascada). */
export async function snapshotPolizaForAssetRevert(
  companyId: string,
  polizaId: string
): Promise<DeletedPolizaSnapshot> {
  const sb = getRequiredSupabase();
  const [{ data: head }, { data: movs }] = await Promise.all([
    sb.from('polizas').select('concepto, origin').eq('id', polizaId).maybeSingle(),
    sb.from('poliza_movements').select('referencia').eq('poliza_id', polizaId)
  ]);
  return {
    companyId,
    polizaId,
    concepto: String(head?.concepto ?? ''),
    origin: head?.origin ? String(head.origin) : null,
    referencias: (movs ?? []).map((m: Record<string, unknown>) => String(m.referencia ?? ''))
  };
}

async function decrementAssetsByCount(
  companyId: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  countByAssetId?: ReadonlyMap<string, number>
): Promise<void> {
  const sb = getRequiredSupabase();
  for (const r of rows) {
    const status = String(r.estatus || 'ACTIVO');
    if (status === 'BAJA') continue;
    const dec = countByAssetId ? (countByAssetId.get(String(r.id)) ?? 1) : 1;
    const { error } = await sb
      .from('fixed_assets')
      .update({
        meses_depreciados_previos: Math.max(0, Math.floor(Number(r.meses_depreciados_previos || 0)) - dec),
        estatus: status === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : status
      })
      .eq('id', String(r.id))
      .eq('company_id', companyId);
    if (error) throw new Error(error.message);
  }
}

/**
 * P0-23: deshace depreciación (incluyendo `fixed_asset_depreciation_entries`),
 * baja de activo (`baja_poliza_id`) y `inventory_periods.poliza_id`
 * ligados a una póliza eliminada en fallback cuando no se usó RPC atómica.
 */
export async function revertSupabaseAssetLinksForDeletedPoliza(snap: DeletedPolizaSnapshot): Promise<void> {
  const sb = getRequiredSupabase();
  const poliza = {
    concepto: snap.concepto,
    origin: snap.origin,
    movements: snap.referencias.map((referencia) => ({ referencia }))
  };

  let deletedEntriesCount = 0;
  const delEntriesRes = await sb
    .from('fixed_asset_depreciation_entries')
    .delete()
    .eq('company_id', snap.companyId)
    .eq('poliza_id', snap.polizaId)
    .select('asset_id');

  if (delEntriesRes.error) {
    if (!isMissingDepEntriesTable(delEntriesRes.error)) {
      throw new Error(delEntriesRes.error.message);
    }
  } else if (Array.isArray(delEntriesRes.data) && delEntriesRes.data.length > 0) {
    const countByAssetId = new Map<string, number>();
    for (const entry of delEntriesRes.data as Array<{ asset_id?: string }>) {
      if (!entry.asset_id) continue;
      countByAssetId.set(entry.asset_id, (countByAssetId.get(entry.asset_id) ?? 0) + 1);
    }
    deletedEntriesCount = countByAssetId.size;
    if (countByAssetId.size > 0) {
      const { data: rows, error: selErr } = await sb
        .from('fixed_assets')
        .select('id, meses_depreciados_previos, estatus')
        .eq('company_id', snap.companyId)
        .in('id', Array.from(countByAssetId.keys()));
      if (selErr) throw new Error(selErr.message);
      await decrementAssetsByCount(snap.companyId, (rows ?? []) as Array<Record<string, unknown>>, countByAssetId);
    }
  }

  if (deletedEntriesCount === 0 && hasExistingDepreciationPoliza([poliza])) {
    const codes = extractDepreciatedAssetCodes([poliza]);
    if (codes.size > 0) {
      const { data: rows, error: selErr } = await sb
        .from('fixed_assets')
        .select('id, codigo, meses_depreciados_previos, estatus')
        .eq('company_id', snap.companyId)
        .in('codigo', Array.from(codes));
      if (selErr) throw new Error(selErr.message);
      await decrementAssetsByCount(snap.companyId, (rows ?? []) as Array<Record<string, unknown>>);
    }
  }

  const { data: bajaRows, error: bajaSelErr } = await sb
    .from('fixed_assets')
    .select('id, tasa_anual_pct, meses_depreciados_previos')
    .eq('company_id', snap.companyId)
    .eq('baja_poliza_id', snap.polizaId);
  if (bajaSelErr) throw new Error(bajaSelErr.message);
  for (const r of (bajaRows ?? []) as Array<Record<string, unknown>>) {
    const tasa = Number(r.tasa_anual_pct || 0);
    const meses = Math.max(0, Math.floor(Number(r.meses_depreciados_previos || 0)));
    const vidaUtilMeses = tasa > 0 ? Math.ceil(1200 / tasa) : Number.POSITIVE_INFINITY;
    const restoredStatus = meses >= vidaUtilMeses ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';
    const { error: bajaErr } = await sb
      .from('fixed_assets')
      .update({ baja_poliza_id: null, estatus: restoredStatus, fecha_baja: null, precio_venta: null })
      .eq('company_id', snap.companyId)
      .eq('id', String(r.id));
    if (bajaErr) throw new Error(bajaErr.message);
  }

  const { error: invErr } = await sb
    .from('inventory_periods')
    .update({ poliza_id: null })
    .eq('company_id', snap.companyId)
    .eq('poliza_id', snap.polizaId);
  if (invErr) throw new Error(invErr.message);
}
