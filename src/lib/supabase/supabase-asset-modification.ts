import { assertAssetDates } from '../../shared/asset-dates';
import { getRequiredSupabase } from '../supabase';
import { toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import type { FixedAssetCategory, FixedAssetRecord, VehicleCapType } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { assertSupabasePeriodOpen } from './supabase-polizas';

export interface UpdateFixedAssetPayload {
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

export async function executeSupabaseFixedAssetUpdate(
  assetId: string,
  payload: UpdateFixedAssetPayload,
  targetYear?: number,
  targetPeriod?: number
): Promise<{ companyId: string; effYear: number; effPeriod: number }> {
  const sb = getRequiredSupabase();
  const { data: existing, error: fetchErr } = await sb
    .from('fixed_assets').select('*').eq('id', assetId).maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!existing) throw new Error('Activo fijo no encontrado');

  if (existing.baja_poliza_id) throw new Error('Revierte la póliza de baja antes de editar el activo fijo.');
  const companyId = String(existing.company_id);
  const { data: comp } = await sb
    .from('companies').select('current_year, current_period').eq('id', companyId).maybeSingle();
  const effYear = targetYear || Number(comp?.current_year) || 2026;
  const effPeriod = targetPeriod || Number(comp?.current_period) || 10;
  assertAssetDates(payload.fechaAdquisicion ?? existing.fecha_adquisicion,
    payload.fechaBaja !== undefined ? payload.fechaBaja : existing.fecha_baja);
  const dates = new Set([existing.fecha_baja, payload.fechaAdquisicion]);
  if (!Number(existing.meses_depreciados_previos)) dates.add(existing.fecha_adquisicion);
  if (payload.mesesDepreciadosPrevios !== undefined && payload.mesesDepreciadosPrevios < 1) {
    dates.add(payload.fechaAdquisicion ?? existing.fecha_adquisicion);
  }
  for (const date of dates) {
    if (!date) continue;
    const { year, month } = parseCalendarDate(date);
    await assertSupabasePeriodOpen(companyId, year, month);
  }
  await assertSupabasePeriodOpen(companyId, effYear, effPeriod);
  if (payload.fechaBaja) {
    const bajaDate = parseCalendarDate(payload.fechaBaja, effYear, effPeriod);
    await assertSupabasePeriodOpen(companyId, bajaDate.year, bajaDate.month);
  }

  const nextMoi = payload.montoOriginalInversion ?? Number(existing.monto_original_inversion || 0);
  const nextRate = payload.tasaAnualPct ?? Number(existing.tasa_anual_pct || 10);
  const nextMonths =
    payload.mesesDepreciadosPrevios !== undefined
      ? Math.max(0, Math.floor(payload.mesesDepreciadosPrevios))
      : Number(existing.meses_depreciados_previos || 0);
  const nextAccumCents = Math.round((toCents(nextMoi) * (nextRate / 100) * nextMonths) / 12);
  const autoEstatus: FixedAssetRecord['estatus'] =
    payload.estatus !== undefined
      ? payload.estatus
      : existing.estatus === 'BAJA'
        ? 'BAJA'
        : toCents(nextMoi) > 0 && nextAccumCents >= toCents(nextMoi)
          ? 'TOTALMENTE_DEPRECIADO'
          : 'ACTIVO';

  if (payload.inpcAdquisicion !== undefined && (!Number.isFinite(payload.inpcAdquisicion) || payload.inpcAdquisicion <= 0)) {
    throw new Error('El INPC de adquisición debe ser mayor a cero.');
  }
  if (payload.inpcMedioPeriodo !== undefined && (!Number.isFinite(payload.inpcMedioPeriodo) || payload.inpcMedioPeriodo <= 0)) {
    throw new Error('El INPC medio del periodo debe ser mayor a cero.');
  }

  const { error } = await sb
    .from('fixed_assets')
    .update({
      ...(payload.codigo !== undefined ? { codigo: payload.codigo.trim().toUpperCase() } : {}),
      ...(payload.nombre !== undefined ? { nombre: payload.nombre.trim() } : {}),
      ...(payload.categoria !== undefined ? { categoria: payload.categoria } : {}),
      ...(payload.fechaAdquisicion !== undefined ? { fecha_adquisicion: payload.fechaAdquisicion } : {}),
      monto_original_inversion: nextMoi,
      tasa_anual_pct: nextRate,
      meses_depreciados_previos: nextMonths,
      ...(payload.inpcAdquisicion !== undefined ? { inpc_adquisicion: payload.inpcAdquisicion } : {}),
      ...(payload.inpcMedioPeriodo !== undefined ? { inpc_medio_periodo: payload.inpcMedioPeriodo } : {}),
      ...(payload.fechaBaja !== undefined ? { fecha_baja: payload.fechaBaja } : {}),
      ...(payload.precioVenta !== undefined ? { precio_venta: payload.precioVenta } : {}),
      ...(payload.bajaPolizaId !== undefined ? { baja_poliza_id: payload.bajaPolizaId } : {}),
      ...(payload.vehicleCapType !== undefined ? { vehicle_cap_type: payload.vehicleCapType } : {}),
      estatus: autoEstatus
    })
    .eq('id', assetId);
  if (error) throw new Error(error.message);

  logCompanyAuditEvent({
    companyId,
    action: autoEstatus === 'BAJA' ? 'FIXED_ASSET_BAJA' : 'FIXED_ASSET_UPDATE',
    entityType: 'fixed_assets',
    entityId: assetId,
    metadata: { estatus: autoEstatus, mesesDepreciadosPrevios: nextMonths }
  });
  return { companyId, effYear, effPeriod };
}
