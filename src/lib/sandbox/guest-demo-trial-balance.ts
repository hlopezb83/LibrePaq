import { computeFinancialStatementsData, withOpeningBalance } from '../../shared/engine/financial-reports.engine';
import type { Company } from '../../shared/types';
import { getGuestDemoState, type GuestDemoState } from './guest-demo-store';

export { requireDemoCompany as getDemoCompanyOrFirst } from './guest-demo-store';

export function demoAccountBalances(state: GuestDemoState, companyId: string) {
  return state.accounts.filter(a => a.companyId === companyId).map(withOpeningBalance);
}

export function demoMovements(state: GuestDemoState, companyId: string, throughYear?: number) {
  return state.polizas
    .filter(p => p.companyId === companyId && (throughYear === undefined || p.ejercicio <= throughYear))
    .flatMap(p => p.movements.map(m => ({
      account_id: m.accountId,
      cargo: m.cargo,
      abono: m.abono,
      polizas: { company_id: p.companyId, ejercicio: p.ejercicio, periodo: p.periodo }
    })));
}

export function demoFinancialStatements(state: GuestDemoState, company: Company, year: number, period: number) {
  return computeFinancialStatementsData(
    company, demoAccountBalances(state, company.id), demoMovements(state, company.id), year, period
  );
}

export function computeDemoTrialBalance(comp: Company, y: number, p: number) {
  return demoFinancialStatements(getGuestDemoState(), comp, y, p).trialBalance;
}
