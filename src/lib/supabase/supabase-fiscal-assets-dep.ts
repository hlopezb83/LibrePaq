import { assertAssetDates } from '../../shared/asset-dates';
import { getRequiredSupabase } from '../supabase';
import { parseCalendarDate } from '../../shared/date-utils';
import { buildFixedAssetDisposalPolizaPlan, type BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import type { Poliza } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchSupabaseCustomInpcEntries, mapSupabaseFixedAsset } from './supabase-fiscal-assets-helpers';
import { fetchSupabaseDepreciationHistoryMap } from './supabase-fiscal-assets-history';
import { tryFixedAssetBajaAtomicRpc } from './supabase-fiscal-assets-rpc';
export { type UpdateFixedAssetPayload, executeSupabaseFixedAssetUpdate } from './supabase-asset-modification';
export { applySupabaseAssetPostDepreciationUpdates, revertSupabaseDepreciationForPoliza } from './supabase-depreciation-state';

export { fetchSupabaseDepreciationHistoryMap };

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
  assertAssetDates(asset.fechaAdquisicion, payload.fechaBaja);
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
