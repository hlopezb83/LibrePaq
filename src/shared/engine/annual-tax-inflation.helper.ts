import type { AccountWithBalance, CustomInpcEntry } from '../types';
import type { AnnualInflationMonthlyRow, AnnualInflationResult } from '../types/annual-tax.types';
import { MESES_SAT } from '../sat-constants';
import { fromCents, toCents } from './invariants-and-math';
import type { AnnualMonthlyBalancesInput } from './annual-tax.engine';
import { CREDIT_PREFIXES, DEBT_PREFIXES, pickEvalAccounts, truncate4, resolveAnnualInpcPair, hasPrefix, isExcludedInflationCredit, isExcludedInflationDebt, normalizeMonthlyBalances } from './annual-inflation-inputs';
export { pickEvalAccounts, truncate4, resolveAnnualInpcPair } from './annual-inflation-inputs';

export function computeAnnualInflation(
  ejercicio: number,
  monthlyBalancesByPeriod: AnnualMonthlyBalancesInput,
  fallbackTrialBalance: readonly AccountWithBalance[],
  inpcAnteriorInput?: number,
  inpcActualInput?: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): AnnualInflationResult {
  const { inpcCierreAnterior, inpcCierreActual } = resolveAnnualInpcPair(
    ejercicio,
    inpcAnteriorInput,
    inpcActualInput,
    customInpcEntries
  );
  const periods = normalizeMonthlyBalances(monthlyBalancesByPeriod, fallbackTrialBalance);
  const monthlyRows: AnnualInflationMonthlyRow[] = [];
  let sumCreditosCents = 0;
  let sumDeudasCents = 0;

  for (const item of periods) {
    let monthCreditosCents = 0;
    let monthDeudasCents = 0;
    for (const acc of pickEvalAccounts(item.accounts)) {
      const balCents = toCents(acc.finalBalance);
      if (hasPrefix(acc, CREDIT_PREFIXES) && !isExcludedInflationCredit(acc)) {
        monthCreditosCents += Math.max(0, balCents);
      } else if (hasPrefix(acc, DEBT_PREFIXES) && !isExcludedInflationDebt(acc)) {
        monthDeudasCents += Math.max(0, balCents);
      }
    }
    sumCreditosCents += monthCreditosCents;
    sumDeudasCents += monthDeudasCents;
    const mesNombre = MESES_SAT.find((m) => m.periodo === item.periodo)?.nombre ?? `Mes ${item.periodo}`;
    monthlyRows.push({ periodo: item.periodo, mesNombre, creditosCierre: fromCents(monthCreditosCents), deudasCierre: fromCents(monthDeudasCents) });
  }

  const divisor = Math.max(1, periods.length);
  const promedioCreditosCents = Math.round(sumCreditosCents / divisor);
  const promedioDeudasCents = Math.round(sumDeudasCents / divisor);
  const diffCents = promedioDeudasCents - promedioCreditosCents;
  const factorAjuste = truncate4(inpcCierreAnterior > 0 && inpcCierreActual > inpcCierreAnterior ? inpcCierreActual / inpcCierreAnterior - 1 : 0);
  const tipo: AnnualInflationResult['tipo'] = diffCents > 0 ? 'ACUMULABLE' : diffCents < 0 ? 'DEDUCIBLE' : 'NEUTRO';

  return {
    promedioCreditos: fromCents(promedioCreditosCents),
    promedioDeudas: fromCents(promedioDeudasCents),
    diferenciaPromedios: fromCents(Math.abs(diffCents)),
    tipo,
    inpcCierreAnterior,
    inpcCierreActual,
    factorAjuste,
    ajusteAcumulable: fromCents(diffCents > 0 ? Math.round(diffCents * factorAjuste) : 0),
    ajusteDeducible: fromCents(diffCents < 0 ? Math.round(Math.abs(diffCents) * factorAjuste) : 0),
    monthlyRows
  };
}

export function isBankIsrRetentionAccount(
  a: Pick<AccountWithBalance, 'isAffectable' | 'code' | 'satGroupCode' | 'name'>
): boolean {
  return (
    a.isAffectable &&
    (a.code.startsWith('113-02') ||
      (a.satGroupCode ?? '').startsWith('113.02') ||
      (a.satGroupCode ?? '').startsWith('113.03')) &&
    (a.code === '113-02-002' || /banco|sistema\s*financiero|inter[eé]s|art\.?\s*54/i.test(a.name))
  );
}

export function isPendingCollection113Account(
  a: Pick<AccountWithBalance, 'code' | 'name'>
): boolean {
  return a.code === '113-01-003' || a.code === '113-02-003' || /pendiente\s+de\s+cobro/i.test(a.name ?? '');
}

export function sumMonthlyIsrRetentionChargesCents(monthlyBalancesByPeriod: AnnualMonthlyBalancesInput): number {
  let tbRetChargesCents = 0;
  for (const item of normalizeMonthlyBalances(monthlyBalancesByPeriod, [])) {
    for (const acc of pickEvalAccounts(item.accounts)) {
      if (!isBankIsrRetentionAccount(acc) && !isPendingCollection113Account(acc) && (acc.code === '113-02-001' || acc.satGroupCode === '113.02')) {
        tbRetChargesCents += Math.max(0, toCents(acc.periodCharges));
      }
    }
  }
  return tbRetChargesCents;
}

export function sumMonthlyBankIsrRetentionChargesCents(monthlyBalancesByPeriod: AnnualMonthlyBalancesInput): number {
  let bankRetChargesCents = 0;
  for (const item of normalizeMonthlyBalances(monthlyBalancesByPeriod, [])) {
    for (const acc of pickEvalAccounts(item.accounts)) {
      if (isBankIsrRetentionAccount(acc)) {
        bankRetChargesCents += Math.max(0, toCents(acc.periodCharges));
      }
    }
  }
  return bankRetChargesCents;
}
