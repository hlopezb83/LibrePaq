import { getRequiredSupabase, supabase } from '../supabase';
import { computeCostOfSales, computeInventoryInputsFromMovements, computePurchasesFromMovements, type CostPolizaMovementInput } from '../../shared/engine/cost-of-sales.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { InventoryMethod, InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';

export const cleanAmount = (val: unknown): number => fromCents(Math.max(0, toCents(Number(val ?? 0))));

export const inventoryPeriod = {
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

    if (curRes.error) throw new Error('No se pudo consultar el inventario del periodo. ' + curRes.error.message);
    if (prevRes.error) throw new Error('No se pudo consultar el inventario anterior. ' + prevRes.error.message);
    const row = curRes.data as Record<string, unknown> | null;
    const prevRow = prevRes.data as Record<string, unknown> | null;
    const accounts = rawAccounts.map((r) => mapSupabaseAccount(r as Record<string, unknown>));
    const method: InventoryMethod = row?.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO';
    const linkedPolizaId = row?.poliza_id ? String(row.poliza_id) : null;
    const typedMovs: CostPolizaMovementInput[] = movs;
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
};
