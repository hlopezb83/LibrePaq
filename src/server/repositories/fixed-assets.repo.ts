import { assertAssetDates } from '../../shared/asset-dates';
import { db, type FixedAssetDbRow } from '../connection';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import type { FixedAssetCategory, FixedAssetRecord, FixedAssetsResponse, VehicleCapType } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { deleteCustomInpcEntrySqlite, listCustomInpcEntriesSqlite, upsertCustomInpcEntrySqlite } from './fixed-assets-inpc.repo';
import { generateMonthlyDepreciationPoliza, revertDepreciationForPolizaRepo } from './fixed-assets-history.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { getFixedAssetsResponse } from './fixed-assets-queries';
export { getFixedAssetsResponse } from './fixed-assets-queries';
export { retireFixedAssetRecord, deleteFixedAssetRecord } from './fixed-assets-retirement';

export {
  deleteCustomInpcEntrySqlite,
  generateMonthlyDepreciationPoliza,
  listCustomInpcEntriesSqlite,
  revertDepreciationForPolizaRepo,
  upsertCustomInpcEntrySqlite
};

export interface UpdateFixedAssetInput {
  codigo?: string;
  nombre?: string;
  categoria?: FixedAssetCategory;
  fechaAdquisicion?: string;
  montoOriginalInversion?: number;
  tasaAnualPct?: number;
  mesesDepreciadosPrevios?: number;
  inpcAdquisicion?: number;
  inpcMedioPeriodo?: number;
  estatus?: FixedAssetRecord['estatus'];
  fechaBaja?: string | null;
  precioVenta?: number | null;
  bajaPolizaId?: string | null;
  vehicleCapType?: VehicleCapType | null;
}

export function createFixedAssetRecord(
  companyId: string,
  input: {
    codigo: string;
    nombre: string;
    categoria: FixedAssetCategory;
    fechaAdquisicion: string;
    cfdiUuid?: string | null;
    montoOriginalInversion: number;
    tasaAnualPct: number;
    mesesDepreciadosPrevios?: number;
    inpcAdquisicion?: number;
    inpcMedioPeriodo?: number;
    cuentaActivoCode?: string;
    cuentaDepAcumCode?: string;
    cuentaGastoDepCode?: string;
    vehicleCapType?: VehicleCapType | null;
  },
  actor?: { userId?: string | null; userEmail?: string | null }
): FixedAssetsResponse {
  const company = getCompanyById(companyId, actor?.userId, actor?.userEmail);
  const effYear = company?.currentYear || 2026;
  const effPeriod = company?.currentPeriod || 10;
  assertPeriodOpen(companyId, effYear, effPeriod);
  assertAssetDates(input.fechaAdquisicion);
  const priorMonths = Math.max(0, Math.floor(input.mesesDepreciadosPrevios ?? 0));
  if (priorMonths === 0) {
    const { year: acqYear, month: acqPeriod } = parseCalendarDate(input.fechaAdquisicion);
    assertPeriodOpen(companyId, acqYear, acqPeriod);
  }
  const moiCents = Math.max(0, toCents(input.montoOriginalInversion));
  const annualRate = Math.max(0, Math.min(100, input.tasaAnualPct)) / 100;
  const priorAccumCents = priorMonths > 0 ? Math.round((moiCents * annualRate * priorMonths) / 12) : 0;
  const estatus: FixedAssetRecord['estatus'] = moiCents > 0 && priorAccumCents >= moiCents ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';
  const id = `fa_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO fixed_assets (
      id, company_id, codigo, nombre, categoria, fecha_adquisicion, cfdi_uuid,
      monto_original_inversion, tasa_anual_pct, meses_depreciados_previos,
      inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code, cuenta_dep_acum_code,
      cuenta_gasto_dep_code, estatus, vehicle_cap_type, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, companyId, input.codigo.trim().toUpperCase(), input.nombre.trim(), input.categoria,
    input.fechaAdquisicion, input.cfdiUuid || null, fromCents(moiCents), input.tasaAnualPct, priorMonths,
    input.inpcAdquisicion ?? 132.54, input.inpcMedioPeriodo ?? 136.82,
    input.cuentaActivoCode || '156-01-001', input.cuentaDepAcumCode || '171-01-001',
    input.cuentaGastoDepCode || '601-01-006', estatus, input.vehicleCapType ?? null, now
  );
  return getFixedAssetsResponse(companyId);
}

export function updateFixedAssetRecord(
  assetId: string,
  payload: UpdateFixedAssetInput,
  targetYear?: number,
  targetPeriod?: number,
  actor?: { userId?: string | null; userEmail?: string | null }
): FixedAssetsResponse | null {
  const row = db.query('SELECT * FROM fixed_assets WHERE id = ?').get(assetId) as FixedAssetDbRow | null;
  if (!row) return null;

  const company = getCompanyById(row.company_id, actor?.userId, actor?.userEmail);
  if (row.baja_poliza_id) throw new Error('Revierte la póliza de baja antes de editar el activo fijo.');
  const effYear = targetYear || company?.currentYear || 2026;
  const effPeriod = targetPeriod || company?.currentPeriod || 10;
  assertPeriodOpen(row.company_id, effYear, effPeriod);
  assertAssetDates(payload.fechaAdquisicion ?? row.fecha_adquisicion,
    payload.fechaBaja !== undefined ? payload.fechaBaja : row.fecha_baja);
  const nextMonths = Math.max(0, Math.floor(payload.mesesDepreciadosPrevios ?? Number(row.meses_depreciados_previos)));
  if ((!Number(row.meses_depreciados_previos) || (!nextMonths && !payload.fechaAdquisicion)) && row.fecha_adquisicion) {
    const oldAcq = parseCalendarDate(row.fecha_adquisicion);
    assertPeriodOpen(row.company_id, oldAcq.year, oldAcq.month);
  }
  if (payload.fechaAdquisicion) {
    const newAcq = parseCalendarDate(payload.fechaAdquisicion);
    assertPeriodOpen(row.company_id, newAcq.year, newAcq.month);
  }
  if (row.fecha_baja) {
    const oldBaja = parseCalendarDate(row.fecha_baja);
    assertPeriodOpen(row.company_id, oldBaja.year, oldBaja.month);
  }
  if (payload.fechaBaja) {
    const bajaDate = parseCalendarDate(payload.fechaBaja);
    assertPeriodOpen(row.company_id, bajaDate.year, bajaDate.month);
  }

  const nextMoi = payload.montoOriginalInversion ?? Number(row.monto_original_inversion);
  const nextRate = payload.tasaAnualPct ?? Number(row.tasa_anual_pct);
  const nextAccumCents = Math.round((toCents(nextMoi) * (nextRate / 100) * nextMonths) / 12);
  const autoEstatus: FixedAssetRecord['estatus'] = payload.estatus !== undefined
    ? payload.estatus
    : row.estatus === 'BAJA' ? 'BAJA' : toCents(nextMoi) > 0 && nextAccumCents >= toCents(nextMoi) ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';

  db.prepare(`
    UPDATE fixed_assets SET
      codigo = ?, nombre = ?, categoria = ?, fecha_adquisicion = ?,
      monto_original_inversion = ?, tasa_anual_pct = ?, meses_depreciados_previos = ?,
      inpc_adquisicion = ?, inpc_medio_periodo = ?, estatus = ?,
      fecha_baja = ?, precio_venta = ?, baja_poliza_id = ?, vehicle_cap_type = ?
    WHERE id = ?
  `).run(
    payload.codigo !== undefined ? payload.codigo.trim().toUpperCase() : row.codigo,
    payload.nombre !== undefined ? payload.nombre.trim() : row.nombre,
    payload.categoria ?? row.categoria,
    payload.fechaAdquisicion ?? row.fecha_adquisicion,
    fromCents(toCents(nextMoi)),
    nextRate,
    nextMonths,
    payload.inpcAdquisicion ?? Number(row.inpc_adquisicion),
    payload.inpcMedioPeriodo ?? Number(row.inpc_medio_periodo),
    autoEstatus,
    payload.fechaBaja !== undefined ? payload.fechaBaja : (row.fecha_baja ?? null),
    payload.precioVenta !== undefined ? payload.precioVenta : (row.precio_venta ?? null),
    payload.bajaPolizaId !== undefined ? payload.bajaPolizaId : (row.baja_poliza_id ?? null),
    payload.vehicleCapType !== undefined ? payload.vehicleCapType : (row.vehicle_cap_type ?? null),
    assetId
  );
  return getFixedAssetsResponse(row.company_id, effYear, effPeriod);
}
