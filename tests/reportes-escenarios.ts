import { withBooks, account, book } from './repositorios-escenarios';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { getAnnualTaxSummaryRepo, upsertFiscalLossRepo } from '../src/server/repositories/annual-tax.repo';
import { getBankReconciliation } from '../src/server/repositories/bank-reconciliation-read';
import { getFiscalWorkpaperReport, getCxcCxpAgingRepo } from '../src/server/repositories/fiscal.repo';
import { getPolizas } from '../src/server/repositories/polizas.repo';
import { computeTrialBalance } from '../src/server/repositories/trial-balance.repo';
import { buildFinancialStatementsFromTrialBalance } from '../src/shared/engine/financial-statements-from-balance';
import { queryKeys } from '../src/lib/query-keys';
import type { Company } from '../src/shared/types';

function statements(company: Company) {
  const id = company.id;
  book(company, '102', '401', 1840.23);
  book(company, '601', '102', 520.04);
  book(company, '102', '401', 420.15, 9);
  book(company, '601', '102', 19.1, 9);
  const losses = upsertFiscalLossRepo(id, {
    lossYear: 2024, originalAmount: 180, appliedAmount: 10.12, remainingAmount: 169.88,
  });
  const annual = getAnnualTaxSummaryRepo(id, 2026);
  const workpaper = getFiscalWorkpaperReport(id, 2026, 12);
  const reports = (month: number) => buildFinancialStatementsFromTrialBalance(
    company, computeTrialBalance(id, 2026, month), 2026, month);
  const current = reports(10);
  const prev = reports(9);
  const closing = computeTrialBalance(id, 2026, 12);
  const agingData = getCxcCxpAgingRepo(id, '2026-10-31');
  const reconciliation = getBankReconciliation(id, account(company,'102').id, 2026, 10);
  const fiscalData = getFiscalWorkpaperReport(id, 2026, 10);
  const polizas = getPolizas(id, 2026);
  const common = { company, ejercicio: 2026, periodo: 10, mesNombre: 'Octubre', onSelectAccount: () => {} };
  const client = () => {
    const q = fiscalClient();
    q.setQueryData(queryKeys.reports(id, 2026, 10), current);
    q.setQueryData(queryKeys.reports(id, 2026, 9), prev);
    q.setQueryData(queryKeys.polizas(id, 2026, 'ALL'), polizas);
    q.setQueryData(['annual-tax-losses', id], losses);
    q.setQueryData(['annual-tax', id, 2026], annual);
    q.setQueryData(['fiscal-workpaper', id, 2026, 12], workpaper);
    q.setQueryData(['accounts', id, 2026, 12], closing);
    q.setQueryData(['fiscal-workpaper', id, 2026, 10], fiscalData);
    return q;
  };
  return { common, agingData, reconciliation, fiscalData, current, prev, client, polizas, annual, losses, workpaper, bank: account(company, '102') };
}

export function reportData() {
  let snapshot: ReturnType<typeof statements> | undefined;
  withBooks(company => { snapshot = statements(company); });
  if (!snapshot) throw Error('No se pudo preparar el ejercicio de prueba');
  return snapshot;
}
