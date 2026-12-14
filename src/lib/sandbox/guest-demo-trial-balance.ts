import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type { Company } from '../../shared/types';
import { getGuestDemoState } from './guest-demo-store';

export { requireDemoCompany as getDemoCompanyOrFirst } from './guest-demo-store';

export function computeDemoTrialBalance(comp: Company, y: number, p: number) {
  const s = getGuestDemoState();
  const accs = s.accounts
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
  return computeFinancialStatementsData(comp, accs, movs, y, p).trialBalance;
}
