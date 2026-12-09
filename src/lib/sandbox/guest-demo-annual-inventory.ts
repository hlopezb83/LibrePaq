import {
  buildAnnualMonthlyBalancesFromMovements,
  computeAnnualFixedAssetFiscalDeduction
} from '../../shared/engine/annual-tax-balances.helper';
import { computeAnnualTaxSummary, resolveAnnualInpcPair } from '../../shared/engine/annual-tax.engine';
import {
  computeCostOfSales,
  computeInventoryInputsFromMovements,
  computePurchasesFromMovements,
  type CostPolizaMovementInput
} from '../../shared/engine/cost-of-sales.engine';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import type { Company } from '../../shared/types';
import { assertDemoPeriodOpen, getGuestDemoState, type GuestDemoState } from './guest-demo-store';
import { getDemoCompanyOrFirst } from './guest-demo-trial-balance';

export function buildDemoInventoryPeriodRecord(
  s: GuestDemoState,
  comp: Company,
  y: number,
  p: number
): InventoryPeriodRecord {
  const found = s.inventoryPeriods.find(
    (ip) => ip.companyId === comp.id && ip.ejercicio === y && ip.periodo === p
  );
  const prevRec = !found
    ? p === 1
      ? s.inventoryPeriods.find((ip) => ip.companyId === comp.id && ip.ejercicio === y - 1 && ip.periodo === 13) ??
        s.inventoryPeriods.find((ip) => ip.companyId === comp.id && ip.ejercicio === y - 1 && ip.periodo === 12)
      : s.inventoryPeriods.find((ip) => ip.companyId === comp.id && ip.ejercicio === y && ip.periodo === p - 1)
    : undefined;
  const method = found?.method ?? ('ANALITICO' as const);
  const linkedPolizaId = found?.polizaId ?? null;
  const companyAccounts = s.accounts.filter((a) => a.companyId === comp.id);
  const movs: CostPolizaMovementInput[] = s.polizas
    .filter((pol) => pol.companyId === comp.id && pol.ejercicio === y && pol.periodo === p)
    .flatMap((pol) =>
      pol.movements.map((m) => ({
        poliza_id: pol.id,
        account_id: m.accountId,
        cargo: m.cargo,
        abono: m.abono,
        polizas: { company_id: pol.companyId, ejercicio: pol.ejercicio, periodo: pol.periodo }
      }))
    );
  const purchasesFromBalance =
    method === 'PERPETUO'
      ? computeInventoryInputsFromMovements(companyAccounts, movs, linkedPolizaId)
      : computePurchasesFromMovements(companyAccounts, movs, linkedPolizaId);
  const initialInventory = found ? found.initialInventory : (prevRec?.finalInventory ?? 0);
  const purchasesOverride = found?.purchasesOverride ?? null;
  const effectivePurchases = purchasesOverride !== null ? purchasesOverride : purchasesFromBalance;
  const finalInventory = found?.finalInventory ?? 0;
  const computed = computeCostOfSales({ initialInventory, purchasesPeriod: effectivePurchases, finalInventory });
  return {
    id: found?.id ?? `inv_${comp.id}_${y}_${p}`,
    companyId: comp.id,
    ejercicio: y,
    periodo: p,
    initialInventory: computed.initialInventory,
    purchasesFromBalance,
    purchasesOverride,
    effectivePurchases: computed.purchasesPeriod,
    finalInventory: computed.finalInventory,
    costOfSales: computed.costOfSales,
    method,
    polizaId: linkedPolizaId,
    updatedAt: found?.updatedAt
  };
}

export const guestDemoAnnualInventory = {
  async getAnnualTaxSummary(companyId: string, ejercicio?: number) {
    const s = getGuestDemoState();
    const comp = getDemoCompanyOrFirst(companyId);
    const y = ejercicio || comp.currentYear;
    const accs = s.accounts.filter((a) => a.companyId === comp.id).map((a) => ({ ...a, initialBalanceComputed: a.initialBalance, periodCharges: 0, periodCredits: 0, finalBalance: a.initialBalance }));
    const movs = s.polizas.filter((pol) => pol.companyId === comp.id && pol.ejercicio <= y).flatMap((pol) =>
      pol.movements.map((m) => ({ account_id: m.accountId, cargo: m.cargo, abono: m.abono, polizas: { company_id: pol.companyId, ejercicio: pol.ejercicio, periodo: pol.periodo } }))
    );
    const { trialBalance, monthlyBalancesByPeriod } = buildAnnualMonthlyBalancesFromMovements(accs, movs, y);
    const pair = resolveAnnualInpcPair(y);
    const inputs: AnnualTaxInputs = s.annualSnapshots.find((sn) => sn.companyId === comp.id && sn.ejercicio === y) ?? {
      companyId: comp.id, ejercicio: y, ...pair,
      cucaInicial: 0, aportacionesCapital: 0, reduccionesCapital: 0,
      cufinInicial: 0, dividendosPagados: 0, ptuPagadaAnterior: 0, noDeduciblesManual: 0
    };
    const syncedProv = inputs.pagosProvisionalesEfectuados;
    return computeAnnualTaxSummary({
      company: comp, ejercicio: y, trialBalance, monthlyBalancesByPeriod,
      fixedAssetsFiscalDeduction: computeAnnualFixedAssetFiscalDeduction(s.fixedAssets.filter((fa) => fa.companyId === comp.id), y),
      paymentsProvisioned: syncedProv !== undefined ? Math.max(0, Number(syncedProv)) : 0,
      perdidasFiscalesPendientes: 0, isrRetenidoAcreditable: 0, inputs
    });
  },

  async saveAnnualTaxInputs(companyId: string, payload: AnnualTaxInputs) {
    assertDemoPeriodOpen(companyId, payload.ejercicio, 12);
    const s = getGuestDemoState();
    s.annualSnapshots = [...s.annualSnapshots.filter((sn) => !(sn.companyId === companyId && sn.ejercicio === payload.ejercicio)), payload];
    return this.getAnnualTaxSummary(companyId, payload.ejercicio);
  },

  async getInventoryPeriod(companyId: string, ejercicio?: number, periodo?: number): Promise<InventoryPeriodRecord> {
    const comp = getDemoCompanyOrFirst(companyId);
    return buildDemoInventoryPeriodRecord(getGuestDemoState(), comp, ejercicio || comp.currentYear, periodo || comp.currentPeriod);
  },

  async saveInventoryPeriod(companyId: string, payload: Partial<InventoryPeriodRecord>): Promise<InventoryPeriodRecord> {
    const s = getGuestDemoState();
    const comp = getDemoCompanyOrFirst(companyId);
    const y = payload.ejercicio || comp.currentYear;
    const p = payload.periodo || comp.currentPeriod;
    assertDemoPeriodOpen(companyId, y, p);
    const initInv = Number(payload.initialInventory ?? 0);
    const finInv = Number(payload.finalInventory ?? 0);
    const ov = payload.purchasesOverride ?? null;
    const existing = s.inventoryPeriods.find((ip) => ip.companyId === companyId && ip.ejercicio === y && ip.periodo === p);
    const rec: InventoryPeriodRecord = {
      id: `inv_${companyId}_${y}_${p}`, companyId, ejercicio: y, periodo: p,
      initialInventory: initInv, purchasesFromBalance: 0, purchasesOverride: ov,
      effectivePurchases: ov ?? 0, finalInventory: finInv,
      costOfSales: 0, method: payload.method || 'ANALITICO',
      polizaId: payload.polizaId !== undefined ? payload.polizaId : (existing?.polizaId ?? null),
      updatedAt: new Date().toISOString()
    };
    s.inventoryPeriods = [...s.inventoryPeriods.filter((ip) => !(ip.companyId === companyId && ip.ejercicio === y && ip.periodo === p)), rec];
    return this.getInventoryPeriod(companyId, y, p);
  }
};
