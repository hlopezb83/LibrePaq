import { assertAssetDates } from '../../shared/asset-dates';
import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { buildFixedAssetDisposalPolizaPlan, type BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import { parseCalendarDate } from '../../shared/date-utils';
import type { FixedAssetsResponse, Poliza } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { getCompanyById } from './companies.repo';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { createPolizaTransaction } from './polizas.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getFixedAssetsResponse } from './fixed-assets-queries';

export function retireFixedAssetRecord(
  assetId: string,
  input: { fechaBaja: string; precioVenta: number; generatePoliza?: boolean; cuentaCobroCode?: string; ivaRatePct?: BajaIvaRatePct }
): { assets: FixedAssetsResponse; poliza: Poliza | null } | null {
  const row = db.query('SELECT * FROM fixed_assets WHERE id = ?').get(assetId) as FixedAssetDbRow | null;
  if (!row) return null;
  const asset = mapFixedAssetRow(row);
  assertAccountingInvariant(asset.estatus !== 'BAJA', 'ALREADY_RETIRED', 'El activo fijo ya fue dado de baja.');

  assertAssetDates(asset.fechaAdquisicion, input.fechaBaja);
  const bajaDate = parseCalendarDate(input.fechaBaja);
  assertPeriodOpen(asset.companyId, bajaDate.year, bajaDate.month);

  let createdPoliza: Poliza | null = null;
  const plan = input.generatePoliza !== false
    ? buildFixedAssetDisposalPolizaPlan({
        asset,
        accounts: getAccounts(asset.companyId),
        fechaBaja: input.fechaBaja,
        precioVenta: input.precioVenta,
        cuentaCobroCode: input.cuentaCobroCode,
        customInpcEntries: listCustomInpcEntriesSqlite(asset.companyId),
        ivaRatePct: input.ivaRatePct ?? 16
      })
    : null;

  const tx = db.transaction(() => {
    if (plan) {
      createdPoliza = createPolizaTransaction({
        companyId: asset.companyId,
        ejercicio: bajaDate.year,
        periodo: bajaDate.month,
        tipo: plan.polizaType,
        fecha: input.fechaBaja,
        concepto: plan.polizaConcept,
        cfdiUuid: null,
        origin: 'MANUAL',
        movements: plan.movements
      });
    }
    const upd = db.prepare(
      "UPDATE fixed_assets SET estatus = ?, fecha_baja = ?, precio_venta = ?, baja_poliza_id = ? WHERE id = ? AND estatus <> 'BAJA'"
    ).run('BAJA', input.fechaBaja, Math.max(0, input.precioVenta), createdPoliza?.id ?? null, assetId);
    assertAccountingInvariant(upd.changes > 0, 'ALREADY_RETIRED', 'El activo fijo ya fue dado de baja.');
  });
  tx();

  return { assets: getFixedAssetsResponse(asset.companyId, bajaDate.year, bajaDate.month), poliza: createdPoliza };
}

export function deleteFixedAssetRecord(
  assetId: string,
  actor?: { userId?: string | null; userEmail?: string | null }
): boolean {
  const row = db
    .query('SELECT company_id, baja_poliza_id, fecha_adquisicion, fecha_baja, meses_depreciados_previos FROM fixed_assets WHERE id = ?')
    .get(assetId) as { company_id: string; baja_poliza_id?: string | null; fecha_adquisicion?: string; fecha_baja?: string | null; meses_depreciados_previos?: number } | null;
  if (!row) return false;
  if (row.baja_poliza_id) throw new Error('Revierte la póliza de baja antes de eliminar el activo fijo.');
  const company = getCompanyById(row.company_id, actor?.userId, actor?.userEmail);
  assertPeriodOpen(row.company_id, company?.currentYear || 2026, company?.currentPeriod || 10);
  if (Number(row.meses_depreciados_previos ?? 0) === 0 && row.fecha_adquisicion) {
    const acq = parseCalendarDate(row.fecha_adquisicion);
    assertPeriodOpen(row.company_id, acq.year, acq.month);
  }
  if (row.fecha_baja) {
    const baja = parseCalendarDate(row.fecha_baja);
    assertPeriodOpen(row.company_id, baja.year, baja.month);
  }
  const res = db.prepare('DELETE FROM fixed_assets WHERE id = ?').run(assetId);
  return res.changes > 0;
}
