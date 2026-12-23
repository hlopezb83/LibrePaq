import { buildAddPosting } from '../../shared/engine/add-posting';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import { checkCfdi69BBlock, getCfdiAccountingDate, getCfdiCounterpartyRfc, type BatchPreparedCfdiPlan } from '../../shared/engine/auto-poliza-batch';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type { AccountWithBalance, CfdiDocument, Company, ThirdPartyRecord } from '../../shared/types';
import type { AutoPolizaOptionsPayload } from '../data-client.types';
import { buildDemoRelatedCfdiOverrides } from './guest-demo-segments';
import { requireDemoCompany, assertDemoPeriodOpen, type GuestDemoState } from './guest-demo-store';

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

  const comp = requireDemoCompany(cfdi.companyId, s);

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
  const plan = buildAddPosting(cfdi, trialBalance, {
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
