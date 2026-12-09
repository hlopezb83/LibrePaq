import { fromCents, toCents } from '../../shared/accounting-engine';
import { isOnOrBeforeCutoff } from '../../shared/engine/bank-line-dedup';
import { buildBankReconciliationViewRows } from '../../shared/engine/bank-reconciliation-validation.engine';
import type { BankReconciliationResponse, Company } from '../../shared/types';
import type {
  BankN1ApplyItem,
  BankN1ApplyResponse,
  BankN1MatchProposal,
  BankN1ProposeResponse
} from '../../shared/types/bank-n1.types';
import { applyDemoBankN1Matches, proposeDemoBankN1Matches } from './guest-demo-n1';
import { getGuestDemoState, type GuestDemoState } from './guest-demo-store';
import { computeDemoTrialBalance, getDemoCompanyOrFirst } from './guest-demo-trial-balance';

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

export const guestDemoBankReconciliation = {
  async getBankReconciliation(
    companyId: string,
    accountId?: string,
    year?: number,
    period?: number
  ): Promise<BankReconciliationResponse> {
    const s = getGuestDemoState();
    const comp = getDemoCompanyOrFirst(companyId);
    const y = year || comp.currentYear;
    const p = period || comp.currentPeriod;
    const bankAcc =
      s.accounts.find((a) => a.companyId === comp.id && a.id === accountId) ||
      s.accounts.find((a) => a.companyId === comp.id && a.code.startsWith('102') && a.isAffectable)!;
    const trialBalance = computeDemoTrialBalance(comp, y, p);
    const resolvedBankAcc = trialBalance.find((a) => a.id === bankAcc.id) ?? {
      ...bankAcc,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: 0
    };
    return buildDemoBankReconciliationResponse({ s, comp, y, p, resolvedBankAcc });
  },

  async proposeBankN1Matches(
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    maxGroupSize = 5,
    toleranceCents = 5
  ): Promise<BankN1ProposeResponse> {
    const recon = await this.getBankReconciliation(companyId, accountId, year, period);
    return proposeDemoBankN1Matches(companyId, recon, maxGroupSize, toleranceCents);
  },

  async applyBankN1Matches(
    companyId: string,
    accountId: string,
    items: ReadonlyArray<BankN1ApplyItem | BankN1MatchProposal>,
    year?: number,
    period?: number
  ): Promise<BankN1ApplyResponse> {
    const recon = await this.getBankReconciliation(companyId, accountId, year, period);
    const applied = applyDemoBankN1Matches(companyId, recon, items);
    const updatedRecon = await this.getBankReconciliation(companyId, accountId, year, period);
    return { ...applied, reconciliation: updatedRecon };
  }
};
