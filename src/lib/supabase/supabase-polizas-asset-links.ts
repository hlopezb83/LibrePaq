import { getRequiredSupabase } from '../supabase';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';

export interface DeletedPolizaSnapshot {
  companyId: string;
  polizaId: string;
  concepto: string;
  origin: string | null;
  referencias: string[];
}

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

/**
 * P0-23: deshace depreciación, baja de activo (`baja_poliza_id`) y `inventory_periods.poliza_id`
 * ligados a una póliza eliminada. No depende de `supabasePolizas` (evita import circular).
 */
export async function revertSupabaseAssetLinksForDeletedPoliza(snap: DeletedPolizaSnapshot): Promise<void> {
  const sb = getRequiredSupabase();
  const poliza = {
    concepto: snap.concepto,
    origin: snap.origin,
    movements: snap.referencias.map((referencia) => ({ referencia }))
  };

  if (hasExistingDepreciationPoliza([poliza])) {
    const codes = extractDepreciatedAssetCodes([poliza]);
    if (codes.size > 0) {
      const { data: rows, error: selErr } = await sb
        .from('fixed_assets')
        .select('id, codigo, meses_depreciados_previos, estatus')
        .eq('company_id', snap.companyId)
        .in('codigo', Array.from(codes));
      if (selErr) throw new Error(selErr.message);
      for (const r of (rows ?? []) as Array<Record<string, unknown>>) {
        const status = String(r.estatus || 'ACTIVO');
        if (status === 'BAJA') continue;
        const { error } = await sb
          .from('fixed_assets')
          .update({
            meses_depreciados_previos: Math.max(0, Math.floor(Number(r.meses_depreciados_previos || 0)) - 1),
            estatus: status === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : status
          })
          .eq('id', String(r.id))
          .eq('company_id', snap.companyId);
        if (error) throw new Error(error.message);
      }
    }
  }

  const { error: bajaErr } = await sb
    .from('fixed_assets')
    .update({ baja_poliza_id: null, estatus: 'ACTIVO', fecha_baja: null, precio_venta: null })
    .eq('company_id', snap.companyId)
    .eq('baja_poliza_id', snap.polizaId);
  if (bajaErr) throw new Error(bajaErr.message);

  const { error: invErr } = await sb
    .from('inventory_periods')
    .update({ poliza_id: null })
    .eq('company_id', snap.companyId)
    .eq('poliza_id', snap.polizaId);
  if (invErr) throw new Error(invErr.message);
}
