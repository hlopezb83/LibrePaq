import { isOnOrBeforeCutoff } from '../../shared/engine/bank-line-dedup';
import { buildBankReconciliationViewRows } from '../../shared/engine/bank-reconciliation-validation.engine';
import {
  computeCostOfSales,
  computeInventoryInputsFromMovements,
  computePurchasesFromMovements,
  type CostPolizaMovementInput
} from '../../shared/engine/cost-of-sales.engine';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse, Company } from '../../shared/types';
import type { InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import type { GuestDemoState } from './guest-demo-store';

export function buildDemoBankReconciliationResponse(params: {
  s: GuestDemoState;
  comp: Company;
  y: number;
  p: number;
  resolvedBankAcc: BankReconciliationResponse['account'];
}): BankReconciliationResponse {
  const { s, comp, y, p, resolvedBankAcc } = params;
  const allMappedLines = s.bankLines
    .filter(
      (l) =>
        l.companyId === comp.id &&
        l.accountId === resolvedBankAcc.id &&
        isOnOrBeforeCutoff(l.ejercicio, l.periodo, y, p)
    )
    .map((l) => ({ ...l }));
  const activeLineIds = new Set(
    allMappedLines.filter((l) => Boolean(l.matchedMovementId)).map((l) => l.id)
  );
  const n1MatchedIds = new Set<string>();
  const n1MovsByLineId = new Map<string, string[]>();
  for (const m of s.bankMatches) {
    if (m.companyId !== comp.id || !activeLineIds.has(m.bankLineId)) continue;
    n1MatchedIds.add(m.movementId);
    const list = n1MovsByLineId.get(m.bankLineId) ?? [];
    list.push(m.movementId);
    n1MovsByLineId.set(m.bankLineId, list);
  }
  const allPolizas = s.polizas.filter(
    (pol) => pol.companyId === comp.id && isOnOrBeforeCutoff(pol.ejercicio, pol.periodo, y, p)
  );
  const { statementLines, bookMovements } = buildBankReconciliationViewRows({
    allMappedLines,
    allPolizas,
    n1MatchedIds,
    n1MovsByLineId,
    accountId: resolvedBankAcc.id,
    accountCode: resolvedBankAcc.code,
    currentYear: y,
    currentPeriod: p
  });
  const closureKey = `${comp.id}:${resolvedBankAcc.id}:${y}:${p}`;
  const saldoBancoCierre = closureKey in s.bankClosures ? s.bankClosures[closureKey] : null;
  return {
    account: resolvedBankAcc,
    ejercicio: y,
    periodo: p,
    statementLines,
    bookMovements,
    summary: {
      saldoInicialLibros: resolvedBankAcc.initialBalanceComputed,
      saldoFinalLibros: resolvedBankAcc.finalBalance,
      totalDepositosBanco: fromCents(statementLines.reduce((acc, l) => acc + toCents(l.abonoBanco), 0)),
      totalRetirosBanco: fromCents(statementLines.reduce((acc, l) => acc + toCents(l.cargoBanco), 0)),
      movimientosConciliados: statementLines.filter((l) => l.matchedMovementId).length,
      movimientosPendientesBanco: statementLines.filter((l) => !l.matchedMovementId).length,
      movimientosPendientesLibros: bookMovements.filter((b) => !b.isMatched).length,
      saldoBancoCierre
    }
  };
}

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
