import { getRequiredSupabase, isCiMockRpcFallbackError, supabase } from '../supabase';
import { toCents } from '../../shared/engine/invariants-and-math';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import type { PolizaType } from '../../shared/types';
import type { InventoryPeriodRecord, SaveInventoryPeriodPayload } from '../../shared/types/cost-of-sales.types';
import { logCompanyAuditEvent } from './audit-logger';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import { buildPolizaMovementInsertRows, resolveAccountsMap, type PolizaMovementInput } from './supabase-polizas-mappers';
import { cleanAmount, inventoryPeriod } from './supabase-inventory-period';

export interface SaveInventoryPeriodWithPolizaPayload {
  inventory: SaveInventoryPeriodPayload;
  poliza: {
    id?: string;
    tipo: PolizaType;
    fecha: string;
    concepto: string;
    origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
    ejercicio: number;
    periodo: number;
    systemJobKey?: string | null;
    movements: PolizaMovementInput[];
  };
  previousPolizaId?: string | null;
}

function validateManualInventory(payload: SaveInventoryPeriodPayload) {
  if (payload.purchasesOverride != null &&
      toCents(cleanAmount(payload.finalInventory)) >
        toCents(cleanAmount(payload.initialInventory)) + toCents(cleanAmount(payload.purchasesOverride))) {
    throw new Error('El inventario final excede las existencias disponibles.');
  }
}

export const supabaseInventory = {
  ...inventoryPeriod,

  async saveInventoryPeriod(companyId: string, payload: SaveInventoryPeriodPayload): Promise<InventoryPeriodRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    validateManualInventory(payload);
    const ejercicio = Math.round(Number(payload.ejercicio));
    const periodo = Math.round(Number(payload.periodo));
    if (!Number.isFinite(ejercicio) || ejercicio < 2000 || ejercicio > 2100) {
      throw new Error('El ejercicio debe estar entre 2000 y 2100.');
    }
    if (!Number.isFinite(periodo) || periodo < 1 || periodo > 13) {
      throw new Error('El periodo debe estar entre 1 y 13.');
    }
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);

    const sb = getRequiredSupabase();
    const { data: linked, error: readError } = await sb.from('inventory_periods')
      .select('poliza_id').eq('company_id', companyId).eq('ejercicio', ejercicio).eq('periodo', periodo).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (linked?.poliza_id) throw new Error('El inventario tiene una póliza vinculada. Revisa y elimina la póliza antes de modificar el inventario.');
    const record: Record<string, unknown> = {
      id: `inv_${companyId}_${ejercicio}_${periodo}`,
      company_id: companyId,
      ejercicio,
      periodo,
      initial_inventory: cleanAmount(payload.initialInventory),
      purchases_override:
        payload.purchasesOverride !== undefined && payload.purchasesOverride !== null
          ? cleanAmount(payload.purchasesOverride)
          : null,
      final_inventory: cleanAmount(payload.finalInventory),
      method: payload.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO',
      updated_at: new Date().toISOString()
    };
    if (payload.polizaId !== undefined) record.poliza_id = payload.polizaId;

    const { error } = await sb.from('inventory_periods').upsert(record, { onConflict: 'company_id,ejercicio,periodo' });
    if (error) throw new Error(error.message);
    return this.getInventoryPeriod(companyId, ejercicio, periodo);
  },

  async saveInventoryPeriodWithPoliza(
    companyId: string,
    payload: SaveInventoryPeriodWithPolizaPayload
  ): Promise<{ poliza: { id: string; folio: number }; inventory: InventoryPeriodRecord }> {
    if (!supabase) throw new Error('Supabase no disponible');
    validateManualInventory(payload.inventory);
    const ejercicio = Math.round(Number(payload.inventory.ejercicio));
    const periodo = Math.round(Number(payload.inventory.periodo));
    if (!Number.isFinite(ejercicio) || ejercicio < 2000 || ejercicio > 2100) {
      throw new Error('El ejercicio debe estar entre 2000 y 2100.');
    }
    if (!Number.isFinite(periodo) || periodo < 1 || periodo > 13) {
      throw new Error('El periodo debe estar entre 1 y 13.');
    }
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);

    const sb = getRequiredSupabase();
    const accMap = await resolveAccountsMap(companyId);
    validateDoubleEntryMovements(payload.poliza.movements, accMap);

    const polizaId = payload.poliza.id || `pol_${crypto.randomUUID().slice(0, 12)}`;
    const movRows = buildPolizaMovementInsertRows(
      polizaId,
      payload.poliza.movements,
      accMap,
      payload.poliza.concepto,
      null
    );
    const inventoryJson = {
      id: `inv_${companyId}_${ejercicio}_${periodo}`,
      company_id: companyId,
      ejercicio,
      periodo,
      initial_inventory: cleanAmount(payload.inventory.initialInventory),
      purchases_override:
        payload.inventory.purchasesOverride !== undefined && payload.inventory.purchasesOverride !== null
          ? cleanAmount(payload.inventory.purchasesOverride)
          : null,
      final_inventory: cleanAmount(payload.inventory.finalInventory),
      method: payload.inventory.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO',
      updated_at: new Date().toISOString()
    };
    const polizaJson = {
      id: polizaId,
      tipo: payload.poliza.tipo,
      fecha: payload.poliza.fecha,
      ejercicio,
      periodo,
      concepto: payload.poliza.concepto.trim(),
      cfdiUuid: null,
      origin: payload.poliza.origin || 'MANUAL',
      systemJobKey: payload.poliza.systemJobKey ?? null
    };

    if (typeof sb.rpc === 'function') {
      const { data, error } = await sb.rpc('save_inventory_period_with_poliza_atomic', {
        p_company_id: companyId,
        p_inventory: inventoryJson,
        p_poliza: polizaJson,
        p_movements: movRows,
        p_previous_poliza_id: payload.previousPolizaId ?? null
      });
      if (!error && data) {
        const res = data as { polizaId?: string; folio?: number };
        const resolvedId = res.polizaId || polizaId;
        const resolvedFolio = Number(res.folio || 1);
        logCompanyAuditEvent({
          companyId,
          action: 'POLIZA_CREATE',
          entityType: 'poliza',
          entityId: resolvedId,
          metadata: { tipo: payload.poliza.tipo, folio: resolvedFolio, ejercicio, periodo }
        });
        const inventory = await this.getInventoryPeriod(companyId, ejercicio, periodo);
        return { poliza: { id: resolvedId, folio: resolvedFolio }, inventory };
      }
      if (error && !isCiMockRpcFallbackError(error)) {
        throw new Error(error.message);
      }
    }

    const createdPol = await supabasePolizas.createPoliza({
      companyId,
      tipo: payload.poliza.tipo,
      fecha: payload.poliza.fecha,
      ejercicio,
      periodo,
      concepto: payload.poliza.concepto,
      origin: payload.poliza.origin || 'MANUAL',
      systemJobKey: payload.poliza.systemJobKey ?? null,
      movements: payload.poliza.movements
    });
    const inventory = await this.saveInventoryPeriod(companyId, {
      ...payload.inventory,
      polizaId: createdPol.id
    });
    return { poliza: { id: createdPol.id, folio: createdPol.folio }, inventory };
  }
};
