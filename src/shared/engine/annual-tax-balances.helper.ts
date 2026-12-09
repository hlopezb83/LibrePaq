import type { Account, AccountWithBalance, CustomInpcEntry } from '../types';
import type { FiscalLossCarryforward } from '../types/fiscal-annual.types';
import { getInpcMedioPeriodo, getOfficialInpc } from '../sat-inpc-catalog';
import { resolveFiscalAccount } from './auto-poliza.engine';
import { computeAnnualFixedAssetFiscalDeduction } from './annual-tax-assets.helper';
import { isResultOfExerciseAccount } from './financial-reports-helpers';
import { rollUpTrialBalanceAccounts, type JoinedPolizaMovementInput } from './financial-reports.engine';
import { fromCents, toCents } from './invariants-and-math';
import type { AnnualTaxMonthlyBalance } from './annual-tax.engine';
import {
  computeAnnualInflation,
  pickEvalAccounts,
  resolveAnnualInpcPair,
  sumMonthlyIsrRetentionChargesCents,
  truncate4
} from './annual-tax-inflation.helper';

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

/**
 * Actualiza y aplica pérdidas fiscales pendientes por año de origen conforme al Art. 57 LISR (vigencia 10 años).
 */
export function computeArt57LossCarryforwards(
  losses: readonly FiscalLossCarryforward[],
  ejercicio: number,
  utilidadFiscalCents: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): {
  pendientesNominalCents: number;
  actualizadasCents: number;
  aplicadasCents: number;
} {
  const inpcJunActual = getInpcMedioPeriodo(ejercicio, 6, customInpcEntries);
  const eligible = [...losses]
    .filter((l) => l.lossYear < ejercicio && ejercicio - l.lossYear <= 10 && l.remainingAmount > 0)
    .sort((a, b) => a.lossYear - b.lossYear);

  let pendientesNominalCents = 0;
  let actualizadasCents = 0;
  let appliedTotalCents = 0;
  let remainingUtilCents = Math.max(0, utilidadFiscalCents);

  for (const loss of eligible) {
    const remCents = Math.max(0, toCents(loss.remainingAmount));
    let factor = 1;
    if (loss.inpcLastApplied && loss.inpcLastApplied > 0) {
      factor =
        inpcJunActual >= loss.inpcLastApplied
          ? Math.max(1, truncate4(inpcJunActual / loss.inpcLastApplied))
          : 1;
    } else {
      const firstMonth = loss.inpcFirstUpdateMonth && loss.inpcFirstUpdateMonth >= 1 && loss.inpcFirstUpdateMonth <= 12
        ? loss.inpcFirstUpdateMonth
        : 7;
      const inpcFirst =
        getOfficialInpc(loss.lossYear, firstMonth, customInpcEntries) ??
        getInpcMedioPeriodo(loss.lossYear, firstMonth, customInpcEntries);
      const inpcDicLoss =
        getOfficialInpc(loss.lossYear, 12, customInpcEntries) ??
        getInpcMedioPeriodo(loss.lossYear, 12, customInpcEntries);
      const f1 = inpcFirst > 0 && inpcDicLoss >= inpcFirst ? Math.max(1, truncate4(inpcDicLoss / inpcFirst)) : 1;
      const f2 = inpcDicLoss > 0 && inpcJunActual >= inpcDicLoss ? Math.max(1, truncate4(inpcJunActual / inpcDicLoss)) : 1;
      factor = Math.max(1, truncate4(f1 * f2));
    }
    const updCents = Math.round(remCents * factor);
    const appCents = remainingUtilCents > 0 ? Math.min(remainingUtilCents, updCents) : 0;
    remainingUtilCents -= appCents;
    pendientesNominalCents += remCents;
    actualizadasCents += updCents;
    appliedTotalCents += appCents;
  }

  return { pendientesNominalCents, actualizadasCents, aplicadasCents: appliedTotalCents };
}

/**
 * Consolida los pagos provisionales reales de los 12 meses (P01-P12, incluyendo P12 y RESICO PF).
 */
export function computeAnnualProvisionalPayments(params: {
  accounts: readonly Account[];
  movs: readonly JoinedPolizaMovementInput[];
  ejercicio: number;
  taxParameterRows: ReadonlyArray<{ periodo?: number; pagosProvisionalesAnteriores: number }>;
}): number {
  const { accounts, movs, ejercicio, taxParameterRows } = params;
  const provIsrIds = new Set(
    accounts.filter((a) => a.code === '213-01-002' || a.satGroupCode === '213.03').map((a) => a.id)
  );
  const monthCharges = new Map<number, number>();
  const monthCredits = new Map<number, number>();
  let priorOpenLiabilityCents = 0;
  let nextYearP01ChargesCents = 0;
  for (const row of movs) {
    if (!provIsrIds.has(row.account_id)) continue;
    const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    if (!p) continue;
    const cargoCents = toCents(row.cargo);
    const abonoCents = toCents(row.abono);
    if (p.ejercicio < ejercicio) {
      priorOpenLiabilityCents += abonoCents - cargoCents;
    } else if (p.ejercicio === ejercicio + 1 && p.periodo === 1) {
      nextYearP01ChargesCents += cargoCents;
    } else if (p.ejercicio === ejercicio && p.periodo >= 1 && p.periodo <= 12) {
      monthCharges.set(p.periodo, (monthCharges.get(p.periodo) || 0) + cargoCents);
      monthCredits.set(p.periodo, (monthCredits.get(p.periodo) || 0) + abonoCents);
    }
  }

  const priorOpenCents = Math.max(0, priorOpenLiabilityCents);
  const p01Raw = monthCharges.get(1) || 0;
  const p01Credit = monthCredits.get(1) || 0;
  const p01Charge =
    priorOpenCents > 0 ? Math.max(0, p01Raw - priorOpenCents) : p01Credit > 0 ? Math.min(p01Raw, p01Credit) : 0;

  let charges1To11Cents = p01Charge;
  for (let m = 2; m <= 11; m += 1) charges1To11Cents += monthCharges.get(m) || 0;
  const p12CreditCents = monthCredits.get(12) || 0;
  const nextP01ValidCents =
    p12CreditCents > 0 && nextYearP01ChargesCents > 0
      ? Math.min(nextYearP01ChargesCents, p12CreditCents)
      : nextYearP01ChargesCents;
  const charges12AndNextP01Cents = (monthCharges.get(12) || 0) + nextP01ValidCents;
  const totalChargesCents = charges1To11Cents + charges12AndNextP01Cents;
  let totalCreditsCents = 0;
  for (let m = 1; m <= 12; m += 1) totalCreditsCents += monthCredits.get(m) || 0;

  let maxParamPriorCents = 0;
  for (const row of taxParameterRows) {
    maxParamPriorCents = Math.max(maxParamPriorCents, Math.max(0, toCents(row.pagosProvisionalesAnteriores)));
  }

  const p12FallbackCents = nextP01ValidCents > 0 ? nextP01ValidCents : p12CreditCents;
  if (totalChargesCents > 0) {
    if (charges1To11Cents === 0 && maxParamPriorCents > 0) {
      return fromCents(maxParamPriorCents + (charges12AndNextP01Cents > 0 ? charges12AndNextP01Cents : p12CreditCents));
    }
    return fromCents(Math.max(totalChargesCents, maxParamPriorCents + p12FallbackCents));
  }
  if (maxParamPriorCents > 0) {
    return fromCents(maxParamPriorCents + p12FallbackCents);
  }
  return fromCents(totalCreditsCents);
}
