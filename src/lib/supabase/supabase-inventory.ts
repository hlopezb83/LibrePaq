import { getRequiredSupabase, isCiMockRpcFallbackError, supabase } from '../supabase';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import {
  computeCostOfSales,
  computeInventoryInputsFromMovements,
  computePurchasesFromMovements,
  type CostPolizaMovementInput
} from '../../shared/engine/cost-of-sales.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { PolizaType } from '../../shared/types';
import type { InventoryMethod, InventoryPeriodRecord, SaveInventoryPeriodPayload } from '../../shared/types/cost-of-sales.types';
import { logCompanyAuditEvent } from './audit-logger';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import {
  buildPolizaMovementInsertRows,
  resolveAccountsMap,
  type PolizaMovementInput
} from './supabase-polizas-mappers';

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

const cleanAmount = (val: unknown): number => fromCents(Math.max(0, toCents(Number(val ?? 0))));

export const supabaseInventory = {
  async getInventoryPeriod(companyId: string, ejercicio?: number, periodo?: number): Promise<InventoryPeriodRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    const sb = getRequiredSupabase();

    const { data: cRow } = await sb.from('companies').select('*').eq('id', companyId).maybeSingle();
    if (!cRow) throw new Error(`Empresa no encontrada: ${companyId}`);
    const company = mapSupabaseCompany(cRow as Record<string, unknown>);

    const targetYear = ejercicio && ejercicio >= 2000 ? Math.round(ejercicio) : company.currentYear;
    const targetPeriod = periodo && periodo >= 1 && periodo <= 13 ? Math.round(periodo) : company.currentPeriod;

    const prevQuery =
      targetPeriod === 1
        ? sb
            .from('inventory_periods')
            .select('final_inventory')
            .eq('company_id', company.id)
            .eq('ejercicio', targetYear - 1)
            .in('periodo', [12, 13])
            .order('periodo', { ascending: false })
            .limit(1)
            .maybeSingle()
        : sb
            .from('inventory_periods')
            .select('final_inventory')
            .eq('company_id', company.id)
            .eq('ejercicio', targetYear)
            .eq('periodo', targetPeriod - 1)
            .maybeSingle();

    const [curRes, prevRes, rawAccounts, movs] = await Promise.all([
      sb.from('inventory_periods').select('*').eq('company_id', company.id).eq('ejercicio', targetYear).eq('periodo', targetPeriod).maybeSingle(),
      prevQuery,
      fetchAllRows(async (from, to) =>
        sb.from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).range(from, to)
      ),
      fetchAllRows(async (from, to) =>
        sb
          .from('poliza_movements')
          .select('poliza_id, account_id, cargo, abono, polizas!inner(company_id, ejercicio, periodo)')
          .eq('polizas.company_id', company.id)
          .eq('polizas.ejercicio', targetYear)
          .eq('polizas.periodo', targetPeriod)
          .order('id', { ascending: true })
          .range(from, to)
      )
    ]);

    const row = curRes.data as Record<string, unknown> | null;
    const prevRow = prevRes.data as Record<string, unknown> | null;
    const accounts = rawAccounts.map((r) => mapSupabaseAccount(r as Record<string, unknown>));
    const method: InventoryMethod = row?.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO';
    const linkedPolizaId = row?.poliza_id ? String(row.poliza_id) : null;
    const typedMovs = movs as unknown as CostPolizaMovementInput[];
    const purchasesFromBalance =
      method === 'PERPETUO'
        ? computeInventoryInputsFromMovements(accounts, typedMovs, linkedPolizaId)
        : computePurchasesFromMovements(accounts, typedMovs, linkedPolizaId);

    const prevFinal = prevRow ? cleanAmount(prevRow.final_inventory) : 0;
    const initialInventory = row ? cleanAmount(row.initial_inventory) : prevFinal;
    const purchasesOverride = row && row.purchases_override !== null && row.purchases_override !== undefined ? cleanAmount(row.purchases_override) : null;
    const effectivePurchases = purchasesOverride !== null ? purchasesOverride : purchasesFromBalance;
    const finalInventory = row ? cleanAmount(row.final_inventory) : 0;
    const computation = computeCostOfSales({ initialInventory, purchasesPeriod: effectivePurchases, finalInventory });

    return {
      id: row ? String(row.id) : `inv_${company.id}_${targetYear}_${targetPeriod}`,
      companyId: company.id,
      ejercicio: targetYear,
      periodo: targetPeriod,
      initialInventory: computation.initialInventory,
      purchasesFromBalance,
      purchasesOverride,
      effectivePurchases: computation.purchasesPeriod,
      finalInventory: computation.finalInventory,
      costOfSales: computation.costOfSales,
      method,
      polizaId: row?.poliza_id ? String(row.poliza_id) : null,
      updatedAt: row?.updated_at ? String(row.updated_at) : undefined
    };
  },

  async saveInventoryPeriod(companyId: string, payload: SaveInventoryPeriodPayload): Promise<InventoryPeriodRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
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
