import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { assertAccountingInvariant, buildDepreciationPolizaPlan, computeFixedAssetWithDepreciation } from '../../shared/accounting-engine';
import { computeAssetPostDepreciationUpdate, extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { Poliza } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { getCompanyById } from './companies.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { createPolizaTransaction, deletePolizaTransaction, getPolizas } from './polizas.repo';
import { type DepreciationEntryWriteItem, recordSqliteDepreciationEntries, deleteSqliteDepreciationEntriesForPoliza, getSqliteDepreciationHistoryMap } from './fixed-assets-ledger';
export { type DepreciationEntryWriteItem, type DepreciationHistoryLookup, recordSqliteDepreciationEntries, deleteSqliteDepreciationEntriesForPoliza, getSqliteDepreciationHistoryMap } from './fixed-assets-ledger';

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
    .query<{ id: string; codigo: string; meses_depreciados_previos: number; estatus: string }, [string]>('SELECT id, codigo, meses_depreciados_previos, estatus FROM fixed_assets WHERE company_id = ?')
    .all(companyId);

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
    .query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ? ORDER BY fecha_adquisicion ASC, codigo ASC')
    .all(companyId);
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
