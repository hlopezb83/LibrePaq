import { getRequiredSupabase } from '../supabase';
import { toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import {
  buildFixedAssetDisposalPolizaPlan,
  computeAssetPostDepreciationUpdate,
  computeFixedAssetWithDepreciation,
  extractDepreciatedAssetCodes,
  hasExistingDepreciationPoliza,
  type BajaIvaRatePct,
  type CustomInpcLike
} from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetCategory, FixedAssetRecord, FixedAssetWithCalculation, Poliza, VehicleCapType } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { fetchAllRows } from './supabase-pagination';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchSupabaseCustomInpcEntries, mapSupabaseFixedAsset } from './supabase-fiscal-assets-helpers';
import { fetchSupabaseDepreciationHistoryMap, isMissingDepEntriesTable } from './supabase-fiscal-assets-history';
import { tryFixedAssetBajaAtomicRpc } from './supabase-fiscal-assets-rpc';

export { fetchSupabaseDepreciationHistoryMap };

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

  const companyId = String(existing.company_id);
  const { data: comp } = await sb
    .from('companies').select('current_year, current_period').eq('id', companyId).maybeSingle();
  const effYear = targetYear || Number(comp?.current_year) || 2026;
  const effPeriod = targetPeriod || Number(comp?.current_period) || 10;
  // Validar candado en el periodo de movimiento/baja, nunca por fecha_adquisicion histórica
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

export async function executeSupabaseFixedAssetBaja(
  assetId: string,
  payload: { fechaBaja: string; precioVenta: number; generatePoliza?: boolean; cuentaCobroCode?: string; ivaRatePct?: BajaIvaRatePct }
): Promise<{ companyId: string; effYear: number; effPeriod: number; poliza: Poliza | null }> {
  const sb = getRequiredSupabase();
  const { data: existing, error: fetchErr } = await sb.from('fixed_assets').select('*').eq('id', assetId).maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!existing) throw new Error('Activo fijo no encontrado');

  const asset = mapSupabaseFixedAsset(existing as Record<string, unknown>);
  if (asset.estatus === 'BAJA') throw new Error('El activo ya se encuentra dado de baja.');
  const bajaDate = parseCalendarDate(payload.fechaBaja);
  await assertSupabasePeriodOpen(asset.companyId, bajaDate.year, bajaDate.month);

  let createdPoliza: Poliza | null = null;
  let plan: ReturnType<typeof buildFixedAssetDisposalPolizaPlan> | null = null;
  let bajaAccounts: Awaited<ReturnType<typeof supabaseCompaniesAndAccounts.getAccounts>> | undefined;
  if (payload.generatePoliza !== false) {
    const [accounts, customInpcEntries] = await Promise.all([
      supabaseCompaniesAndAccounts.getAccounts(asset.companyId, bajaDate.year, bajaDate.month),
      fetchSupabaseCustomInpcEntries(asset.companyId)
    ]);
    bajaAccounts = accounts;
    plan = buildFixedAssetDisposalPolizaPlan({
      asset,
      accounts,
      fechaBaja: payload.fechaBaja,
      precioVenta: payload.precioVenta,
      cuentaCobroCode: payload.cuentaCobroCode,
      customInpcEntries,
      ivaRatePct: payload.ivaRatePct ?? 16
    });
  }

  const rpcBaja = await tryFixedAssetBajaAtomicRpc({
    companyId: asset.companyId,
    assetId,
    fechaBaja: payload.fechaBaja,
    precioVenta: payload.precioVenta,
    accounts: bajaAccounts,
    plan
  });
  if (rpcBaja.used) {
    createdPoliza = rpcBaja.poliza;
  } else {
    if (plan) {
      createdPoliza = await supabasePolizas.createPoliza({
        companyId: asset.companyId,
        tipo: plan.polizaType,
        fecha: payload.fechaBaja,
        ejercicio: bajaDate.year,
        periodo: bajaDate.month,
        concepto: plan.polizaConcept,
        cfdiUuid: null,
        movements: plan.movements
      });
    }

    try {
      const { data: updatedRows, error } = await sb
        .from('fixed_assets')
        .update({
          estatus: 'BAJA',
          fecha_baja: payload.fechaBaja,
          precio_venta: Math.max(0, payload.precioVenta),
          baja_poliza_id: createdPoliza?.id ?? null
        })
        .eq('id', assetId)
        .eq('company_id', asset.companyId)
        .neq('estatus', 'BAJA')
        .select('id');
      if (error) throw new Error(error.message);
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error('No se pudo actualizar el activo fijo a estatus BAJA (posible baja concurrente).');
      }
    } catch (err) {
      if (createdPoliza) {
        await supabasePolizas.deletePoliza(createdPoliza.id).catch(() => {});
      }
      throw err;
    }
  }

  logCompanyAuditEvent({
    companyId: asset.companyId,
    action: 'FIXED_ASSET_BAJA',
    entityType: 'fixed_assets',
    entityId: assetId,
    metadata: { fechaBaja: payload.fechaBaja, precioVenta: payload.precioVenta, bajaPolizaId: createdPoliza?.id ?? null }
  });
  return { companyId: asset.companyId, effYear: bajaDate.year, effPeriod: bajaDate.month, poliza: createdPoliza };
}

export async function applySupabaseAssetPostDepreciationUpdates(
  companyId: string,
  assets: readonly (FixedAssetRecord & Partial<FixedAssetWithCalculation>)[],
  includedCodes: ReadonlySet<string>,
  periodCtx: {
    ejercicio: number;
    periodo: number;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  },
  polizaId?: string | null,
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): Promise<void> {
  const sb = getRequiredSupabase();
  const appliedPrev: Array<{ id: string; mesesDepreciadosPrevios: number; estatus: FixedAssetRecord['estatus'] }> = [];
  const insertedEntryAssetIds: string[] = [];

  try {
    for (const asset of assets) {
      if (!includedCodes.has(asset.codigo)) continue;
      const nextUpdate = computeAssetPostDepreciationUpdate(asset, periodCtx);
      if (!nextUpdate) continue;

      const { error } = await sb
        .from('fixed_assets')
        .update({ meses_depreciados_previos: nextUpdate.mesesDepreciadosPrevios, estatus: nextUpdate.estatus })
        .eq('id', asset.id)
        .eq('company_id', companyId);
      if (error) throw new Error(error.message);

      appliedPrev.push({ id: asset.id, mesesDepreciadosPrevios: asset.mesesDepreciadosPrevios, estatus: asset.estatus });

      const calc =
        asset.depreciacionMensualContable !== undefined &&
        asset.depreciacionMensualFiscalActualizada !== undefined &&
        asset.factorActualizacionInpc !== undefined
          ? asset
          : computeFixedAssetWithDepreciation(asset, periodCtx, customInpcEntries);
      const entriesTable = sb.from('fixed_asset_depreciation_entries');
      if ('upsert' in entriesTable && typeof entriesTable.upsert === 'function') {
        const { error: entryErr } = await entriesTable.upsert(
          {
            id: `fade_${asset.id}_${periodCtx.ejercicio}_${periodCtx.periodo}`,
            company_id: companyId,
            asset_id: asset.id,
            ejercicio: periodCtx.ejercicio,
            periodo: periodCtx.periodo,
            dep_contable: calc.depreciacionMensualContable ?? 0,
            dep_fiscal_actualizada: calc.depreciacionMensualFiscalActualizada ?? 0,
            factor_inpc: calc.factorActualizacionInpc ?? 1,
            poliza_id: polizaId ?? null
          },
          { onConflict: 'asset_id,ejercicio,periodo' }
        );
        if (entryErr) {
          if (!isMissingDepEntriesTable(entryErr)) throw new Error(entryErr.message);
        } else {
          insertedEntryAssetIds.push(asset.id);
        }
      }
    }
  } catch (err) {
    if (insertedEntryAssetIds.length > 0) {
      await sb
        .from('fixed_asset_depreciation_entries')
        .delete()
        .eq('company_id', companyId)
        .eq('ejercicio', periodCtx.ejercicio)
        .eq('periodo', periodCtx.periodo)
        .in('asset_id', insertedEntryAssetIds);
    }
    for (const prev of appliedPrev) {
      await sb
        .from('fixed_assets')
        .update({ meses_depreciados_previos: prev.mesesDepreciadosPrevios, estatus: prev.estatus })
        .eq('id', prev.id)
        .eq('company_id', companyId);
    }
    throw err;
  }
}

export async function revertSupabaseDepreciationForPoliza(
  companyId: string,
  poliza: Pick<Poliza, 'concepto' | 'origin' | 'movements'> & { id?: string }
): Promise<void> {
  const sb = getRequiredSupabase();
  if (poliza.id) {
    const { error: delEntryErr } = await sb
      .from('fixed_asset_depreciation_entries')
      .delete()
      .eq('company_id', companyId)
      .eq('poliza_id', poliza.id);
    if (delEntryErr && !isMissingDepEntriesTable(delEntryErr)) {
      throw new Error(delEntryErr.message);
    }
  }
  if (!hasExistingDepreciationPoliza([poliza])) return;
  const codes = extractDepreciatedAssetCodes([poliza]);
  if (codes.size === 0) return;

  const rows = await fetchAllRows(async (from, to) =>
    sb
      .from('fixed_assets')
      .select('id, codigo, meses_depreciados_previos, estatus')
      .eq('company_id', companyId)
      .order('id', { ascending: true })
      .range(from, to)
  );

  for (const r of rows as Array<Record<string, unknown>>) {
    const codigo = String(r.codigo || '');
    if (!codes.has(codigo)) continue;
    const prevMonths = Math.max(0, Math.floor(Number(r.meses_depreciados_previos || 0)) - 1);
    const curStatus = String(r.estatus || 'ACTIVO');
    const nextStatus = curStatus === 'TOTALMENTE_DEPRECIADO' ? 'ACTIVO' : curStatus;

    const { error } = await sb
      .from('fixed_assets')
      .update({
        meses_depreciados_previos: prevMonths,
        estatus: nextStatus
      })
      .eq('id', String(r.id))
      .eq('company_id', companyId);
    if (error) throw new Error(error.message);
  }
}
