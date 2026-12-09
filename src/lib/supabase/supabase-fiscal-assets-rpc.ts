import { getRequiredSupabase, isCiMockRpcFallbackError } from '../supabase';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import {
  computeAssetPostDepreciationUpdate,
  computeFixedAssetWithDepreciation,
  type CustomInpcLike
} from '../../shared/engine/fixed-assets.engine';
import type { Account, FixedAssetRecord, FixedAssetWithCalculation, Poliza, PolizaType } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import {
  buildPolizaMovementInsertRows,
  mapSupabasePoliza,
  resolveAccountsMap,
  type PolizaMovementInput
} from './supabase-polizas-mappers';

export async function tryFixedAssetBajaAtomicRpc(params: {
  companyId: string;
  assetId: string;
  fechaBaja: string;
  precioVenta: number;
  accounts?: ReadonlyArray<Account>;
  plan: { polizaType: PolizaType; polizaConcept: string; movements: PolizaMovementInput[] } | null;
}): Promise<{ used: boolean; poliza: Poliza | null }> {
  const sb = getRequiredSupabase();
  if (typeof sb.rpc !== 'function') return { used: false, poliza: null };

  const polizaId = params.plan ? `pol_${crypto.randomUUID().slice(0, 12)}` : null;
  let polizaJson: Record<string, unknown> | null = null;
  let movRows: Array<Record<string, unknown>> | null = null;

  if (params.plan && polizaId) {
    const accMap =
      params.accounts && params.accounts.length > 0
        ? new Map(params.accounts.map((a) => [a.id, a]))
        : await resolveAccountsMap(params.companyId);
    validateDoubleEntryMovements(params.plan.movements, accMap);
    movRows = buildPolizaMovementInsertRows(
      polizaId,
      params.plan.movements,
      accMap,
      params.plan.polizaConcept,
      null
    );
    polizaJson = {
      id: polizaId,
      tipo: params.plan.polizaType,
      fecha: params.fechaBaja,
      concepto: params.plan.polizaConcept,
      cfdiUuid: null,
      origin: 'MANUAL'
    };
  }

  const { data, error } = await sb.rpc('apply_fixed_asset_baja_atomic', {
    p_company_id: params.companyId,
    p_asset_id: params.assetId,
    p_fecha_baja: params.fechaBaja,
    p_precio_venta: Math.max(0, params.precioVenta),
    p_poliza: polizaJson,
    p_movements: movRows
  });

  if (error) {
    if (isCiMockRpcFallbackError(error)) return { used: false, poliza: null };
    throw new Error(error.message);
  }
  if (!data) return { used: false, poliza: null };

  const res = data as { polizaId?: string | null; folio?: number | null; bajaPolizaId?: string | null };
  const resolvedPolizaId = res.polizaId ?? res.bajaPolizaId ?? polizaId;
  const createdPoliza =
    params.plan && resolvedPolizaId && polizaJson
      ? mapSupabasePoliza(
          {
            id: resolvedPolizaId,
            company_id: params.companyId,
            tipo: params.plan.polizaType,
            folio: Number(res.folio || 1),
            fecha: params.fechaBaja,
            ejercicio: Number(params.fechaBaja.slice(0, 4)) || 2026,
            periodo: Number(params.fechaBaja.slice(5, 7)) || 1,
            concepto: params.plan.polizaConcept,
            cfdi_uuid: null,
            origin: 'MANUAL',
            created_at: new Date().toISOString()
          },
          movRows ?? [],
          []
        )
      : null;

  return { used: true, poliza: createdPoliza };
}

export async function tryDepreciationPolizaAtomicRpc(params: {
  companyId: string;
  ejercicio: number;
  periodo: number;
  fecha: string;
  plan: { polizaType: PolizaType; polizaConcept: string; movements: PolizaMovementInput[] };
  accounts?: ReadonlyArray<Account>;
  assets: readonly (FixedAssetRecord & Partial<FixedAssetWithCalculation>)[];
  includedCodes: ReadonlySet<string>;
  periodCtx: {
    ejercicio: number;
    periodo: number;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  };
  customInpcEntries?: ReadonlyArray<CustomInpcLike>;
}): Promise<{ used: boolean; poliza?: Poliza }> {
  const sb = getRequiredSupabase();
  if (typeof sb.rpc !== 'function') return { used: false };

  const accMap =
    params.accounts && params.accounts.length > 0
      ? new Map(params.accounts.map((a) => [a.id, a]))
      : await resolveAccountsMap(params.companyId);
  validateDoubleEntryMovements(params.plan.movements, accMap);

  const polizaId = `pol_${crypto.randomUUID().slice(0, 12)}`;
  const systemJobKey = `DEPRECIATION:${params.ejercicio}-${String(params.periodo).padStart(2, '0')}`;
  const movRows = buildPolizaMovementInsertRows(
    polizaId,
    params.plan.movements,
    accMap,
    params.plan.polizaConcept,
    null
  );

  const assetUpdates: Array<Record<string, unknown>> = [];
  const depEntries: Array<Record<string, unknown>> = [];

  for (const asset of params.assets) {
    if (!params.includedCodes.has(asset.codigo)) continue;
    const nextUpdate = computeAssetPostDepreciationUpdate(asset, params.periodCtx);
    if (!nextUpdate) continue;

    assetUpdates.push({
      id: asset.id,
      assetId: asset.id,
      mesesDepreciadosPrevios: nextUpdate.mesesDepreciadosPrevios,
      estatus: nextUpdate.estatus
    });

    const calc =
      asset.depreciacionMensualContable !== undefined &&
      asset.depreciacionMensualFiscalActualizada !== undefined &&
      asset.factorActualizacionInpc !== undefined
        ? asset
        : computeFixedAssetWithDepreciation(asset, params.periodCtx, params.customInpcEntries);

    depEntries.push({
      id: `fade_${asset.id}_${params.ejercicio}_${params.periodo}`,
      assetId: asset.id,
      depContable: calc.depreciacionMensualContable ?? 0,
      depFiscalActualizada: calc.depreciacionMensualFiscalActualizada ?? 0,
      factorInpc: calc.factorActualizacionInpc ?? 1
    });
  }

  const { data, error } = await sb.rpc('apply_depreciation_poliza_atomic', {
    p_company_id: params.companyId,
    p_ejercicio: params.ejercicio,
    p_periodo: params.periodo,
    p_poliza: {
      id: polizaId,
      tipo: params.plan.polizaType,
      fecha: params.fecha,
      ejercicio: params.ejercicio,
      periodo: params.periodo,
      concepto: params.plan.polizaConcept,
      cfdiUuid: null,
      origin: 'MANUAL',
      systemJobKey
    },
    p_movements: movRows,
    p_asset_updates: assetUpdates,
    p_depreciation_entries: depEntries
  });

  if (error) {
    if (isCiMockRpcFallbackError(error)) return { used: false };
    throw new Error(error.message);
  }
  if (!data) return { used: false };

  const res = data as { polizaId?: string; folio?: number; reviewStatus?: string };
  const finalPolizaId = res.polizaId || polizaId;
  const nextFolio = Number(res.folio || 1);

  logCompanyAuditEvent({
    companyId: params.companyId,
    action: 'POLIZA_CREATE',
    entityType: 'poliza',
    entityId: finalPolizaId,
    metadata: { tipo: params.plan.polizaType, folio: nextFolio, ejercicio: params.ejercicio, periodo: params.periodo }
  });

  return {
    used: true,
    poliza: mapSupabasePoliza(
      {
        id: finalPolizaId,
        company_id: params.companyId,
        tipo: params.plan.polizaType,
        folio: nextFolio,
        fecha: params.fecha,
        ejercicio: params.ejercicio,
        periodo: params.periodo,
        concepto: params.plan.polizaConcept,
        cfdi_uuid: null,
        origin: 'MANUAL',
        system_job_key: systemJobKey,
        review_status: res.reviewStatus ?? 'APROBADA',
        created_at: new Date().toISOString()
      },
      movRows,
      []
    )
  };
}
