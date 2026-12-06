import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import {
  assertAccountingInvariant,
  buildDepreciationPolizaPlan,
  computeFixedAssetWithDepreciation
} from '../../shared/accounting-engine';
import {
  computeAssetPostDepreciationUpdate,
  extractDepreciatedAssetCodes,
  hasExistingDepreciationPoliza,
  resolveMesesDepreciadosAlCorte
} from '../../shared/engine/fixed-assets.engine';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { FixedAssetRecord, Poliza } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { getCompanyById } from './companies.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { createPolizaTransaction, deletePolizaTransaction, getPolizas } from './polizas.repo';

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
    .query(`
      SELECT e.asset_id, e.ejercicio, e.periodo
      FROM fixed_asset_depreciation_entries e
      WHERE e.company_id = ?
        AND (e.poliza_id IS NULL OR EXISTS (SELECT 1 FROM polizas p WHERE p.id = e.poliza_id))
    `)
    .all(companyId) as Array<{ asset_id: string; ejercicio: number; periodo: number }>;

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

export function revertDepreciationForPolizaRepo(
  companyId: string,
  poliza: Pick<Poliza, 'concepto' | 'origin' | 'movements'> & { id?: string }
): void {
  if (poliza.id) {
    deleteSqliteDepreciationEntriesForPoliza(companyId, poliza.id);
  }
  if (!hasExistingDepreciationPoliza([poliza])) return;
  const codes = extractDepreciatedAssetCodes([poliza]);
  if (codes.size === 0) return;

  const updStmt = db.prepare(
    'UPDATE fixed_assets SET meses_depreciados_previos = ?, estatus = ? WHERE id = ? AND company_id = ?'
  );
  const rows = db
    .query('SELECT id, codigo, meses_depreciados_previos, estatus FROM fixed_assets WHERE company_id = ?')
    .all(companyId) as Array<{ id: string; codigo: string; meses_depreciados_previos: number; estatus: string }>;

  const tx = db.transaction(() => {
    for (const r of rows) {
      if (!codes.has(r.codigo)) continue;
      const prevMonths = Math.max(0, Math.floor(Number(r.meses_depreciados_previos)) - 1);
      const nextStatus = r.estatus === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : r.estatus;
      updStmt.run(prevMonths, nextStatus, r.id, companyId);
    }
  });
  tx();
}

export function generateMonthlyDepreciationPoliza(
  companyId: string,
  ejercicio?: number,
  periodo?: number,
  actor?: { userId?: string | null; userEmail?: string | null }
): Poliza {
  const company = getCompanyById(companyId, actor?.userId, actor?.userEmail);
  const effYear = ejercicio || company?.currentYear || 2026;
  const effPeriod = periodo || company?.currentPeriod || 10;
  assertPeriodOpen(companyId, effYear, effPeriod);

  const existing = getPolizas(companyId, effYear, effPeriod);
  assertAccountingInvariant(
    !hasExistingDepreciationPoliza(existing),
    'DUPLICATE_DEPRECIATION',
    `Ya existe una póliza de depreciación registrada para ${effYear}-${String(effPeriod).padStart(2, '0')}`
  );

  const rawRows = db
    .query('SELECT * FROM fixed_assets WHERE company_id = ? ORDER BY fecha_adquisicion ASC, codigo ASC')
    .all(companyId) as FixedAssetDbRow[];
  const assets = rawRows.map(mapFixedAssetRow);
  const accounts = getAccounts(companyId);
  const mesNombre = MESES_SAT.find((m) => m.periodo === effPeriod)?.nombre || `M${effPeriod}`;
  const periodLabel = `${mesNombre} ${effYear}`;
  const history = getSqliteDepreciationHistoryMap(companyId, assets, effYear, effPeriod);
  const targetPeriod = {
    ejercicio: effYear,
    periodo: effPeriod,
    mesesDepreciadosAlCorteByAssetId: history.mesesAlCorteByAssetId
  };
  const customInpcEntries = listCustomInpcEntriesSqlite(companyId);

  const plan = buildDepreciationPolizaPlan(assets, accounts, periodLabel, targetPeriod, customInpcEntries);
  const fecha = getDefaultDateForPeriod(effYear, effPeriod);

  const poliza = createPolizaTransaction({
    companyId,
    ejercicio: effYear,
    periodo: effPeriod,
    tipo: plan.polizaType,
    fecha,
    concepto: plan.polizaConcept,
    cfdiUuid: null,
    origin: 'MANUAL',
    systemJobKey: `DEPRECIATION:${effYear}-${String(effPeriod).padStart(2, '0')}`,
    movements: plan.movements
  });

  const includedCodes = extractDepreciatedAssetCodes([{ concepto: plan.polizaConcept, movements: plan.movements }]);
  const updStmt = db.prepare(
    'UPDATE fixed_assets SET meses_depreciados_previos = ?, estatus = ? WHERE id = ? AND company_id = ?'
  );

  try {
    const historyEntries: DepreciationEntryWriteItem[] = [];
    const tx = db.transaction(() => {
      for (const asset of assets) {
        if (!includedCodes.has(asset.codigo)) continue;
        const nextUpdate = computeAssetPostDepreciationUpdate(asset, targetPeriod);
        if (!nextUpdate) continue;
        const calc = computeFixedAssetWithDepreciation(asset, targetPeriod, customInpcEntries);
        updStmt.run(nextUpdate.mesesDepreciadosPrevios, nextUpdate.estatus, asset.id, companyId);
        historyEntries.push({
          assetId: asset.id,
          depContable: calc.depreciacionMensualContable,
          depFiscalActualizada: calc.depreciacionMensualFiscalActualizada,
          factorInpc: calc.factorActualizacionInpc
        });
      }
      recordSqliteDepreciationEntries({
        companyId, ejercicio: effYear, periodo: effPeriod, polizaId: poliza.id, entries: historyEntries
      });
    });
    tx();
  } catch (err) {
    deleteSqliteDepreciationEntriesForPoliza(companyId, poliza.id);
    deletePolizaTransaction(poliza.id, { skipAssetRevert: true });
    throw err;
  }

  return poliza;
}
