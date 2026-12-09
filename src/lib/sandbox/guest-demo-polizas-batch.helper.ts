import {
  buildAutoPolizaPlan,
  validateDoubleEntryMovements
} from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import {
  buildConcentratedBatchGroups,
  checkCfdi69BBlock,
  getCfdiAccountingDate,
  getCfdiCounterpartyRfc,
  type BatchPreparedCfdiPlan
} from '../../shared/engine/auto-poliza-batch';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  Poliza,
  ThirdPartyRecord
} from '../../shared/types';
import type { AutoPolizaOptionsPayload, CreatePolizaPayload } from '../data-client.types';
import { buildDemoRelatedCfdiOverrides } from './guest-demo-segments';
import { assertDemoPeriodOpen, type GuestDemoState } from './guest-demo-store';

function normName(v?: string | null): string {
  return String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function resolveDemoThirdPartyForCfdi(
  thirdParties: readonly ThirdPartyRecord[],
  companyId: string,
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): ThirdPartyRecord | undefined {
  const rfc = getCfdiCounterpartyRfc(cfdi);
  if (!rfc) return undefined;
  const candidates = thirdParties.filter(
    (t) => t.companyId === companyId && t.rfc.trim().toUpperCase() === rfc
  );
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1 && rfc !== 'XEXX010101000') return candidates[0];

  const cfdiName = normName(cfdi.direction === 'EMITIDO' ? cfdi.receptorNombre : cfdi.emisorNombre);
  if (cfdiName) {
    const exact = candidates.find((c) => normName(c.nombre) === cfdiName);
    if (exact) return exact;
    const byIdFiscal = candidates.find((c) => {
      const fid = normName(c.idFiscal);
      return Boolean(fid) && (cfdiName.includes(fid) || fid === cfdiName);
    });
    if (byIdFiscal) return byIdFiscal;
  }
  return rfc === 'XEXX010101000' ? undefined : candidates[0];
}

export function normalizeDemoBatchGroupingMode(rawMode?: string): BatchPolizaGroupingMode {
  const upper = String(rawMode ?? 'PER_CFDI').trim().toUpperCase();
  if (upper === 'CONCENTRATED_NOMINA' || upper === 'BY_NOMINA') return 'BY_NOMINA';
  if (upper === 'BY_DAY' || upper === 'BY_RFC') return upper;
  return 'PER_CFDI';
}

export function computeDemoTrialBalanceForCompany(
  s: GuestDemoState,
  comp: Company
): AccountWithBalance[] {
  const accs: AccountWithBalance[] = s.accounts
    .filter((a) => a.companyId === comp.id)
    .map((a) => ({
      ...a,
      initialBalanceComputed: a.initialBalance,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: a.initialBalance
    }));
  const movs = s.polizas
    .filter((pol) => pol.companyId === comp.id)
    .flatMap((pol) =>
      pol.movements.map((m) => ({
        account_id: m.accountId,
        cargo: m.cargo,
        abono: m.abono,
        polizas: { company_id: pol.companyId, ejercicio: pol.ejercicio, periodo: pol.periodo }
      }))
    );
  return computeFinancialStatementsData(comp, accs, movs, comp.currentYear, comp.currentPeriod).trialBalance;
}

export function prepareDemoCfdiAutoPoliza(
  s: GuestDemoState,
  cfdi: CfdiDocument,
  options?: AutoPolizaOptionsPayload,
  trialBalanceCache?: Map<string, AccountWithBalance[]>
): BatchPreparedCfdiPlan {
  if (cfdi.polizaId) throw new Error('Este CFDI ya está contabilizado');
  if (cfdi.tipoComprobante === 'T') {
    throw new Error('Los comprobantes de Traslado (T) no generan póliza contable');
  }
  if (cfdi.statusSat === 'CANCELADO') {
    throw new Error('No se pueden contabilizar comprobantes cancelados ante el SAT');
  }
  if (isZeroNetCfdi(cfdi)) {
    throw new Error('Los comprobantes en $0.00 no generan póliza contable');
  }

  const comp = s.companies.find((c) => c.id === cfdi.companyId) ?? s.companies[0];
  if (!comp) throw new Error('Empresa demo no encontrada');

  const thirdParty = resolveDemoThirdPartyForCfdi(s.thirdParties, comp.id, cfdi);
  const efos = checkCfdi69BBlock(cfdi, thirdParty?.estatus69B, null, {
    allowEfos69B: options?.allowEfos69B === true
  });
  if (efos.isBlocked) {
    throw new Error(efos.reason);
  }

  let trialBalance = trialBalanceCache?.get(comp.id);
  if (!trialBalance) {
    trialBalance = computeDemoTrialBalanceForCompany(s, comp);
    trialBalanceCache?.set(comp.id, trialBalance);
  }

  const companyRules = s.accountingRules.filter((r) => r.companyId === comp.id);
  const derivedRelated = buildDemoRelatedCfdiOverrides(cfdi, s.cfdis);
  const plan = buildAutoPolizaPlan(cfdi, trialBalance, {
    ...derivedRelated,
    ...options,
    rules: companyRules,
    thirdParty
  });
  validateDoubleEntryMovements(plan.movements, new Map(trialBalance.map((a) => [a.id, a])));

  const accountingDate = getCfdiAccountingDate(cfdi);
  const { year, month: period } = parseCalendarDate(accountingDate, comp.currentYear, comp.currentPeriod);
  assertDemoPeriodOpen(comp.id, year, period);

  return {
    cfdi,
    plan,
    accountingDate,
    year,
    period,
    counterpartyRfc: getCfdiCounterpartyRfc(cfdi)
  };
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
