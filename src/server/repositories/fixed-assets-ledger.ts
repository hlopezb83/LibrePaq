import { db } from '../connection';
import { resolveMesesDepreciadosAlCorte } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetRecord } from '../../shared/types';

export interface DepreciationEntryWriteItem {
  assetId: string;
  depContable: number;
  depFiscalActualizada: number;
  factorInpc: number;
}

export interface DepreciationHistoryLookup {
  mesesAlCorteByAssetId: Map<string, number>;
  depreciatedAssetIdsInPeriod: Set<string>;
}

/**
 * Registra o actualiza las entradas mensuales en `fixed_asset_depreciation_entries`
 * dentro de la transacción de depreciación en SQLite.
 */
export function recordSqliteDepreciationEntries(params: {
  companyId: string;
  ejercicio: number;
  periodo: number;
  polizaId: string;
  entries: ReadonlyArray<DepreciationEntryWriteItem>;
}): void {
  if (params.entries.length === 0) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO fixed_asset_depreciation_entries (
      id, company_id, asset_id, ejercicio, periodo,
      dep_contable, dep_fiscal_actualizada, factor_inpc, poliza_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(asset_id, ejercicio, periodo) DO UPDATE SET
      dep_contable = excluded.dep_contable,
      dep_fiscal_actualizada = excluded.dep_fiscal_actualizada,
      factor_inpc = excluded.factor_inpc,
      poliza_id = excluded.poliza_id
  `);
  for (const e of params.entries) {
    stmt.run(
      `fade_${e.assetId}_${params.ejercicio}_${params.periodo}`,
      params.companyId,
      e.assetId,
      params.ejercicio,
      params.periodo,
      e.depContable,
      e.depFiscalActualizada,
      e.factorInpc,
      params.polizaId,
      now
    );
  }
}

/**
 * Elimina las entradas de depreciación ligadas a una póliza eliminada en SQLite.
 */
export function deleteSqliteDepreciationEntriesForPoliza(
  companyId: string,
  polizaId: string
): number {
  const res = db
    .prepare('DELETE FROM fixed_asset_depreciation_entries WHERE company_id = ? AND poliza_id = ?')
    .run(companyId, polizaId);
  return res.changes;
}

/**
 * Calcula `mesesDepreciadosAlCorte` <= (ejercicio, periodo) desde `fixed_asset_depreciation_entries`
 * preservando compatibilidad con activos históricos que solo tienen `meses_depreciados_previos`.
 */
export function getSqliteDepreciationHistoryMap(
  companyId: string,
  assets: ReadonlyArray<Pick<FixedAssetRecord, 'id' | 'mesesDepreciadosPrevios'>>,
  ejercicio: number,
  periodo: number
): DepreciationHistoryLookup {
  const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const rows = db
    .query<{ asset_id: string; ejercicio: number; periodo: number }, [string]>(`
      SELECT e.asset_id, e.ejercicio, e.periodo
      FROM fixed_asset_depreciation_entries e
      WHERE e.company_id = ?
        AND (e.poliza_id IS NULL OR EXISTS (SELECT 1 FROM polizas p WHERE p.id = e.poliza_id))
    `)
    .all(companyId);

  const totalByAsset = new Map<string, number>();
  const upToCutoffByAsset = new Map<string, number>();
  const depreciatedAssetIdsInPeriod = new Set<string>();

  for (const r of rows) {
    const y = Number(r.ejercicio);
    const p = Number(r.periodo);
    totalByAsset.set(r.asset_id, (totalByAsset.get(r.asset_id) ?? 0) + 1);
    if (y < ejercicio || (y === ejercicio && p <= cutoffPeriod)) {
      upToCutoffByAsset.set(r.asset_id, (upToCutoffByAsset.get(r.asset_id) ?? 0) + 1);
    }
    if (y === ejercicio && p === periodo) {
      depreciatedAssetIdsInPeriod.add(r.asset_id);
    }
  }

  const mesesAlCorteByAssetId = new Map<string, number>();
  for (const a of assets) {
    const total = totalByAsset.get(a.id) ?? 0;
    const upTo = upToCutoffByAsset.get(a.id) ?? 0;
    mesesAlCorteByAssetId.set(a.id, resolveMesesDepreciadosAlCorte(a.mesesDepreciadosPrevios, upTo, total));
  }

  return { mesesAlCorteByAssetId, depreciatedAssetIdsInPeriod };
}
