import type { Account, AccountWithBalance } from '../types';
import { resolveFiscalAccount } from './auto-poliza.engine';
import { computeAnnualFixedAssetFiscalDeduction } from './annual-tax-assets.helper';
import { isResultOfExerciseAccount } from './financial-reports-helpers';
import { rollUpTrialBalanceAccounts, type JoinedPolizaMovementInput } from './financial-reports.engine';
import { toCents } from './invariants-and-math';
import type { AnnualTaxMonthlyBalance } from './annual-tax.engine';
import { computeAnnualInflation, pickEvalAccounts, resolveAnnualInpcPair, sumMonthlyIsrRetentionChargesCents, truncate4 } from './annual-tax-inflation.helper';
export { computeArt57LossCarryforwards, computeAnnualProvisionalPayments } from './annual-tax-credits';

export {
  computeAnnualFixedAssetFiscalDeduction,
  computeAnnualInflation,
  pickEvalAccounts,
  resolveAnnualInpcPair,
  sumMonthlyIsrRetentionChargesCents,
  truncate4
};

export type AnnualJoinedPolizaMovementInput = JoinedPolizaMovementInput & {
  poliza_id?: string | null;
  referencia?: string | null;
  concepto?: string | null;
};

/**
 * Construye los 12 cortes mensuales acumulados (periodos 1..12, excluyendo P13 para Ajuste Anual por Inflación)
 * y la balanza anual final incluyendo ajustes válidos de Periodo 13 (excluyendo `CIERRE_ANUAL` y cierres manuales).
 */
export function buildAnnualMonthlyBalancesFromMovements(
  accounts: readonly Account[],
  movs: readonly AnnualJoinedPolizaMovementInput[],
  ejercicio: number
): { trialBalance: AccountWithBalance[]; monthlyBalancesByPeriod: AnnualTaxMonthlyBalance[] } {
  const isBsMap = new Map(
    accounts.map((a) => [a.id, a.type === 'ACTIVO' || a.type === 'PASIVO' || a.type === 'CAPITAL'])
  );
  const resultAccIds = new Set(
    accounts.filter((a) => isResultOfExerciseAccount(a)).map((a) => a.id)
  );
  const isPnlMap = new Map(
    accounts.map((a) => [
      a.id,
      a.type === 'INGRESOS' ||
        a.type === 'COSTOS' ||
        a.type === 'GASTOS' ||
        /^[45678]/.test(a.code || '')
    ])
  );

  const openingCharges = new Map<string, number>();
  const openingCredits = new Map<string, number>();
  let unclosedCargoCents = 0;
  let unclosedAbonoCents = 0;
  let hasPriorYearMovements = false;

  const yearMonthCharges = new Map<number, Map<string, number>>();
  const yearMonthCredits = new Map<number, Map<string, number>>();
  for (let m = 1; m <= 12; m += 1) {
    yearMonthCharges.set(m, new Map<string, number>());
    yearMonthCredits.set(m, new Map<string, number>());
  }

  const p13Groups = new Map<
    string,
    {
      origin: string;
      hasPolizaId: boolean;
      hitsResultAcc: boolean;
      hitsPnlAcc: boolean;
      rows: Array<{ account_id: string; cargoCents: number; abonoCents: number }>;
    }
  >();

  for (const row of movs) {
    const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    if (!p) continue;
    const cargoCents = toCents(row.cargo);
    const abonoCents = toCents(row.abono);
    if (p.ejercicio < ejercicio) {
      hasPriorYearMovements = true;
      if (isBsMap.get(row.account_id)) {
        openingCharges.set(row.account_id, (openingCharges.get(row.account_id) || 0) + cargoCents);
        openingCredits.set(row.account_id, (openingCredits.get(row.account_id) || 0) + abonoCents);
      } else {
        unclosedCargoCents += cargoCents;
        unclosedAbonoCents += abonoCents;
      }
    } else if (p.ejercicio === ejercicio && p.periodo >= 1 && p.periodo <= 12) {
      const chgMap = yearMonthCharges.get(p.periodo)!;
      const credMap = yearMonthCredits.get(p.periodo)!;
      chgMap.set(row.account_id, (chgMap.get(row.account_id) || 0) + cargoCents);
      credMap.set(row.account_id, (credMap.get(row.account_id) || 0) + abonoCents);
    } else if (p.ejercicio === ejercicio && p.periodo === 13) {
      const origin = String(p.origin ?? '').trim();
      if (origin === 'CIERRE_ANUAL') continue;
      const polizaId = row.poliza_id ? String(row.poliza_id).trim() : '';
      const groupKey = polizaId || (origin ? `__origin_${origin}__` : '__unorigined__');
      let group = p13Groups.get(groupKey);
      if (!group) {
        group = { origin, hasPolizaId: Boolean(polizaId), hitsResultAcc: false, hitsPnlAcc: false, rows: [] };
        p13Groups.set(groupKey, group);
      }
      if (resultAccIds.has(row.account_id)) group.hitsResultAcc = true;
      if (isPnlMap.get(row.account_id)) group.hitsPnlAcc = true;
      group.rows.push({ account_id: row.account_id, cargoCents, abonoCents });
    }
  }

  const p13Charges = new Map<string, number>();
  const p13Credits = new Map<string, number>();
  for (const group of p13Groups.values()) {
    const isManualClosing = group.hitsResultAcc && (group.hitsPnlAcc || (!group.origin && !group.hasPolizaId));
    if (isManualClosing) continue;
    for (const r of group.rows) {
      p13Charges.set(r.account_id, (p13Charges.get(r.account_id) || 0) + r.cargoCents);
      p13Credits.set(r.account_id, (p13Credits.get(r.account_id) || 0) + r.abonoCents);
    }
  }

  if (unclosedCargoCents > 0 || unclosedAbonoCents > 0) {
    try {
      const capAcc = resolveFiscalAccount(accounts, 'RESULTADO_DEL_EJERCICIO');
      openingCharges.set(capAcc.id, (openingCharges.get(capAcc.id) || 0) + unclosedCargoCents);
      openingCredits.set(capAcc.id, (openingCredits.get(capAcc.id) || 0) + unclosedAbonoCents);
    } catch {
      // Ignorar si el catálogo no tiene cuenta de resultado acumulado
    }
  }

  const runningPriorCharges = new Map(openingCharges);
  const runningPriorCredits = new Map(openingCredits);
  const monthlyBalancesByPeriod: AnnualTaxMonthlyBalance[] = [];

  for (let m = 1; m <= 12; m += 1) {
    const curChg = yearMonthCharges.get(m)!;
    const curCred = yearMonthCredits.get(m)!;
    const rolled = rollUpTrialBalanceAccounts(
      accounts,
      runningPriorCharges,
      runningPriorCredits,
      curChg,
      curCred,
      { zeroResultInitialBalances: hasPriorYearMovements }
    );
    monthlyBalancesByPeriod.push({ periodo: m, accounts: rolled });
    for (const [accId, val] of curChg.entries()) {
      runningPriorCharges.set(accId, (runningPriorCharges.get(accId) || 0) + val);
    }
    for (const [accId, val] of curCred.entries()) {
      runningPriorCredits.set(accId, (runningPriorCredits.get(accId) || 0) + val);
    }
  }

  const trialBalance =
    p13Charges.size > 0 || p13Credits.size > 0
      ? rollUpTrialBalanceAccounts(
          accounts,
          runningPriorCharges,
          runningPriorCredits,
          p13Charges,
          p13Credits,
          { zeroResultInitialBalances: hasPriorYearMovements }
        )
      : (monthlyBalancesByPeriod[11]?.accounts ?? []);
  return { trialBalance: [...trialBalance], monthlyBalancesByPeriod };
}
