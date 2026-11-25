import { db } from '../connection';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';

/**
 * P0-23: al eliminar una póliza se deben deshacer sus efectos laterales:
 *  - depreciación mensual (meses_depreciados_previos / estatus),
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
    .prepare('SELECT referencia FROM poliza_movements WHERE poliza_id = ?')
    .all(polizaId) as Array<{ referencia: string | null }>;
  const poliza = { concepto, origin, movements: movRefs.map((m) => ({ referencia: m.referencia })) };

  if (hasExistingDepreciationPoliza([poliza])) {
    const codes = extractDepreciatedAssetCodes([poliza]);
    if (codes.size > 0) {
      const rows = db
        .prepare('SELECT id, codigo, meses_depreciados_previos, estatus FROM fixed_assets WHERE company_id = ?')
        .all(companyId) as Array<{ id: string; codigo: string; meses_depreciados_previos: number; estatus: string }>;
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

  db.prepare(
    `UPDATE fixed_assets
        SET baja_poliza_id = NULL, estatus = 'ACTIVO', fecha_baja = NULL, precio_venta = NULL
      WHERE company_id = ? AND baja_poliza_id = ?`
  ).run(companyId, polizaId);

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
