import { getRequiredSupabase, isCiMockRpcFallbackError } from '../supabase';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import type { Account, Poliza, PolizaType } from '../../shared/types';
import { buildPolizaMovementInsertRows, mapSupabasePoliza, resolveAccountsMap, type PolizaMovementInput } from './supabase-polizas-mappers';
export { tryDepreciationPolizaAtomicRpc } from './supabase-fiscal-depreciation-rpc';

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
