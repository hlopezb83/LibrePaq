import { db } from '../connection';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';

/**
 * P0-23: al eliminar una póliza se deben deshacer sus efectos laterales:
 *  - entradas en fixed_asset_depreciation_entries + depreciación mensual (meses_depreciados_previos / estatus),
 *  - baja de activo (baja_poliza_id, estatus BAJA, fecha_baja, precio_venta),
 *  - vínculo inventory_periods.poliza_id.
 * Debe invocarse dentro de la transacción de borrado de la póliza.
 */
export function revertAssetLinksForDeletedPolizaTx(
  polizaId: string,
  companyId: string,
  concepto: string,
  origin: string | null
): void {
  const movRefs = db
    .prepare<{ referencia: string | null }, [string]>('SELECT referencia FROM poliza_movements WHERE poliza_id = ?')
    .all(polizaId);
  const poliza = { concepto, origin, movements: movRefs.map((m) => ({ referencia: m.referencia })) };

  const hasEntriesTable = Boolean(
    db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'fixed_asset_depreciation_entries'").get()
  );

  let deletedEntriesCount = 0;
  if (hasEntriesTable) {
    const entryRows = db
      .prepare<{ asset_id: string }, [string, string]>('SELECT asset_id FROM fixed_asset_depreciation_entries WHERE company_id = ? AND poliza_id = ?')
      .all(companyId, polizaId);
    if (entryRows.length > 0) {
      db.prepare('DELETE FROM fixed_asset_depreciation_entries WHERE company_id = ? AND poliza_id = ?').run(
        companyId,
        polizaId
      );
      const countByAssetId = new Map<string, number>();
      for (const e of entryRows) {
        countByAssetId.set(e.asset_id, (countByAssetId.get(e.asset_id) ?? 0) + 1);
      }
      deletedEntriesCount = entryRows.length;
      const selById = db.prepare(
        'SELECT id, meses_depreciados_previos, estatus FROM fixed_assets WHERE id = ? AND company_id = ?'
      );
      const upd = db.prepare(
        'UPDATE fixed_assets SET meses_depreciados_previos = ?, estatus = ? WHERE id = ? AND company_id = ?'
      );
      for (const [assetId, dec] of countByAssetId.entries()) {
        const r = selById.get(assetId, companyId) as
          | { id: string; meses_depreciados_previos: number; estatus: string }
          | undefined;
        if (!r || r.estatus === 'BAJA') continue;
        const prevMonths = Math.max(0, Math.floor(Number(r.meses_depreciados_previos)) - dec);
        const nextStatus = r.estatus === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : r.estatus;
        upd.run(prevMonths, nextStatus, r.id, companyId);
      }
    }
  }

  if (deletedEntriesCount === 0 && hasExistingDepreciationPoliza([poliza])) {
    const codes = extractDepreciatedAssetCodes([poliza]);
    if (codes.size > 0) {
      const rows = db
        .prepare<{ id: string; codigo: string; meses_depreciados_previos: number; estatus: string }, [string]>('SELECT id, codigo, meses_depreciados_previos, estatus FROM fixed_assets WHERE company_id = ?')
        .all(companyId);
      const upd = db.prepare(
        'UPDATE fixed_assets SET meses_depreciados_previos = ?, estatus = ? WHERE id = ? AND company_id = ?'
      );
      for (const r of rows) {
        if (!codes.has(r.codigo) || r.estatus === 'BAJA') continue;
        const prevMonths = Math.max(0, Math.floor(Number(r.meses_depreciados_previos)) - 1);
        const nextStatus = r.estatus === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : r.estatus;
        upd.run(prevMonths, nextStatus, r.id, companyId);
      }
    }
  }

  const bajaAssets = db
    .prepare<{
    id: string;
    tasa_anual_pct: number;
    meses_depreciados_previos: number;
  }, [string, string]>(
      'SELECT id, tasa_anual_pct, meses_depreciados_previos FROM fixed_assets WHERE company_id = ? AND baja_poliza_id = ?'
    )
    .all(companyId, polizaId);
  if (bajaAssets.length > 0) {
    const updBaja = db.prepare(
      'UPDATE fixed_assets SET baja_poliza_id = NULL, estatus = ?, fecha_baja = NULL, precio_venta = NULL WHERE company_id = ? AND id = ?'
    );
    for (const a of bajaAssets) {
      const tasa = Number(a.tasa_anual_pct || 0);
      const meses = Math.max(0, Math.floor(Number(a.meses_depreciados_previos || 0)));
      const vidaUtilMeses = tasa > 0 ? Math.ceil(1200 / tasa) : Number.POSITIVE_INFINITY;
      const restoredStatus = meses >= vidaUtilMeses ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';
      updBaja.run(restoredStatus, companyId, a.id);
    }
  }

  const hasInventory = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'inventory_periods'")
    .get();
  if (hasInventory) {
    db.prepare('UPDATE inventory_periods SET poliza_id = NULL WHERE company_id = ? AND poliza_id = ?').run(
      companyId,
      polizaId
    );
  }
}
