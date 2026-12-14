import { buildConcentratedBatchGroups, type BatchPreparedCfdiPlan } from '../../shared/engine/auto-poliza-batch';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { AccountWithBalance, Poliza } from '../../shared/types';
import type { AutoPolizaOptionsPayload, CreatePolizaPayload } from '../data-client.types';
import { type GuestDemoState } from './guest-demo-store';
import { prepareDemoCfdiAutoPoliza } from './guest-demo-auto-prepare';
export { resolveDemoThirdPartyForCfdi, computeDemoTrialBalanceForCompany, prepareDemoCfdiAutoPoliza } from './guest-demo-auto-prepare';

export function normalizeDemoBatchGroupingMode(rawMode?: string): BatchPolizaGroupingMode {
  const upper = String(rawMode ?? 'PER_CFDI').trim().toUpperCase();
  if (upper === 'CONCENTRATED_NOMINA' || upper === 'BY_NOMINA') return 'BY_NOMINA';
  if (upper === 'BY_DAY' || upper === 'BY_RFC') return upper;
  return 'PER_CFDI';
}

export function linkDemoCfdisToPoliza(
  s: GuestDemoState,
  cfdiIds: readonly string[],
  poliza: Poliza
): void {
  const folioLabel = `${poliza.tipo.slice(0, 3)}-${poliza.folio}`;
  const idSet = new Set(cfdiIds);
  for (const c of s.cfdis) {
    if (idSet.has(c.id)) {
      c.polizaId = poliza.id;
      c.polizaFolio = folioLabel;
    }
  }
}

export async function runDemoConcentratedBatchAutoPoliza(params: {
  s: GuestDemoState;
  cfdiIds: string[];
  groupingMode: BatchPolizaGroupingMode;
  options?: AutoPolizaOptionsPayload;
  createPoliza: (payload: CreatePolizaPayload) => Promise<Poliza>;
  onProgress?: (current: number, total: number) => void;
}): Promise<{
  createdPolizas: Poliza[];
  count: number;
  failedCount: number;
  errors: Array<{ cfdiId: string; error: string }>;
}> {
  const { s, cfdiIds, groupingMode, options, createPoliza, onProgress } = params;
  const createdPolizas: Poliza[] = [];
  const errors: Array<{ cfdiId: string; error: string }> = [];
  const trialBalanceCache = new Map<string, AccountWithBalance[]>();
  const preparedByCompany = new Map<string, BatchPreparedCfdiPlan[]>();

  for (const id of cfdiIds) {
    const cfdi = s.cfdis.find((c) => c.id === id);
    if (!cfdi) {
      errors.push({ cfdiId: id, error: 'CFDI no encontrado' });
      continue;
    }
    try {
      const item = prepareDemoCfdiAutoPoliza(s, cfdi, options, trialBalanceCache);
      const list = preparedByCompany.get(cfdi.companyId) ?? [];
      list.push(item);
      preparedByCompany.set(cfdi.companyId, list);
    } catch (err) {
      errors.push({ cfdiId: id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const segId = options?.businessSegmentId ?? null;
  let processedCount = errors.length;
  for (const [companyId, items] of preparedByCompany.entries()) {
    const groups = buildConcentratedBatchGroups(items, groupingMode);
    for (const grp of groups) {
      try {
        const pol = await createPoliza({
          companyId,
          tipo: grp.polizaType,
          fecha: grp.accountingDate,
          ejercicio: grp.year,
          periodo: grp.period,
          concepto: grp.concepto,
          cfdiUuid: grp.primaryUuid || null,
          cfdiUuids: grp.cfdiUuids,
          origin: 'ADD_AUTO',
          movements: grp.movements.map((m) => ({
            ...m,
            ...(segId ? { businessSegmentId: segId } : {})
          }))
        });
        linkDemoCfdisToPoliza(s, grp.cfdiIds, pol);
        createdPolizas.push(pol);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        for (const cid of grp.cfdiIds) errors.push({ cfdiId: cid, error: msg });
      }
      processedCount += grp.cfdiIds.length;
      onProgress?.(Math.min(cfdiIds.length, processedCount), cfdiIds.length);
    }
  }

  return { createdPolizas, count: createdPolizas.length, failedCount: errors.length, errors };
}
