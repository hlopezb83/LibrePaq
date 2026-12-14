import { fromCents, toCents } from './invariants-and-math';
import { computeTrialBalanceTotals, getRegisteredClosingMovements, isClosingTargetCapitalAccount, serializeClosingMovements, sumClosingCapitalCents, type ClosingMovementCents } from './financial-reports-rollup';
import { buildScopedBucketRows, classifyPnlBucket, getCodePrefixNumber, getLeafIds, isCapitalGanadoAccount, normalizePostCloseP13Accounts, sumRootByTypeCents, type PnlBucket } from './financial-reports-helpers';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../types';

/**
 * Construye los Estados Financieros (Totales de Balanza, Estado de Resultados NIF B-3 Mes/YTD
 * y Balance General NIF B-6) a partir de una balanza de comprobación ya calculada.
 */
export function buildFinancialStatementsFromTrialBalance(
  company: Company,
  computedAccounts: AccountWithBalance[],
  ejercicio: number,
  periodo: number,
  options?: { closingMovementsByAccountId?: ReadonlyMap<string, ClosingMovementCents> }
): FinancialStatementsResponse {
  const totals = computeTrialBalanceTotals(computedAccounts);
  const closingMap = options?.closingMovementsByAccountId ?? getRegisteredClosingMovements(computedAccounts);

  const { isPreCloseP13, accounts: erSourceAccounts } = normalizePostCloseP13Accounts(
    computedAccounts,
    periodo,
    closingMap
  );
  const erLeafIds = getLeafIds(erSourceAccounts);

  const sumBucketCents = (bucket: PnlBucket, expectedNature: 'ACREEDORA' | 'DEUDORA') => {
    let ytd = 0;
    let period = 0;
    for (const a of erSourceAccounts) {
      if (a.type !== 'INGRESOS' && a.type !== 'COSTOS' && a.type !== 'GASTOS') continue;
      if (!erLeafIds.has(a.id)) continue;
      if (classifyPnlBucket(a) !== bucket) continue;
      const sign = a.nature === expectedNature ? 1 : -1;
      ytd += sign * toCents(a.finalBalance);
      period +=
        expectedNature === 'ACREEDORA'
          ? toCents(a.periodCredits) - toCents(a.periodCharges)
          : toCents(a.periodCharges) - toCents(a.periodCredits);
    }
    return { ytd, period };
  };

  const ing = sumBucketCents('INGRESOS', 'ACREEDORA');
  const cos = sumBucketCents('COSTOS', 'DEUDORA');
  const gas = sumBucketCents('GASTOS', 'DEUDORA');
  const rifProd = sumBucketCents('RIF_PRODUCTOS', 'ACREEDORA');
  const rifGas = sumBucketCents('RIF_GASTOS', 'DEUDORA');
  const isr = sumBucketCents('ISR', 'DEUDORA');

  const utilidadBrutaCents = ing.ytd - cos.ytd;
  const utilidadOperativaCents = utilidadBrutaCents - gas.ytd;
  const rifNetoCents = rifProd.ytd - rifGas.ytd;
  const uaiCents = utilidadOperativaCents + rifNetoCents;
  const utilidadNetaCents = uaiCents - isr.ytd;

  const pUtilidadBrutaCents = ing.period - cos.period;
  const pUtilidadOperativaCents = pUtilidadBrutaCents - gas.period;
  const pRifNetoCents = rifProd.period - rifGas.period;
  const pUaiCents = pUtilidadOperativaCents + pRifNetoCents;
  const pUtilidadNetaCents = pUaiCents - isr.period;

  const bsLeafIds = getLeafIds(computedAccounts);
  const isVisibleBsRow = (a: AccountWithBalance, targetType: 'ACTIVO' | 'PASIVO' | 'CAPITAL') =>
    a.type === targetType && (a.level >= 2 || (!a.parentCode && a.isAffectable));

  const erAccById = new Map(erSourceAccounts.map((a) => [a.id, a]));
  const resolveCapitalRow = (a: AccountWithBalance): AccountWithBalance | null => {
    if (!isClosingTargetCapitalAccount(a, closingMap)) return a;
    const effective = isPreCloseP13 ? (erAccById.get(a.id) ?? a) : a;
    return toCents(effective.finalBalance) !== 0 ? effective : null;
  };
  const activosAccs = computedAccounts.filter((a) => isVisibleBsRow(a, 'ACTIVO'));
  const pasivosAccs = computedAccounts.filter((a) => isVisibleBsRow(a, 'PASIVO'));
  const capitalAccs = computedAccounts
    .filter((a) => isVisibleBsRow(a, 'CAPITAL'))
    .map(resolveCapitalRow)
    .filter((a): a is AccountWithBalance => a !== null);

  const totalActivoCents = sumRootByTypeCents(computedAccounts, 'ACTIVO', 'DEUDORA');
  const totalPasivoCents = sumRootByTypeCents(computedAccounts, 'PASIVO', 'ACREEDORA');
  const totalCapitalAllCents = sumRootByTypeCents(computedAccounts, 'CAPITAL', 'ACREEDORA');

  const postCloseCapitalCents = sumClosingCapitalCents(computedAccounts, bsLeafIds, closingMap);
  const preCloseCapitalCents = sumClosingCapitalCents(erSourceAccounts, erLeafIds, closingMap);

  const closingDeltaCapitalCents = isPreCloseP13 ? postCloseCapitalCents - preCloseCapitalCents : 0;
  const totalCapitalBaseCents = totalCapitalAllCents - closingDeltaCapitalCents;
  const totalPasivoMasCapitalCents =
    totalPasivoCents + totalCapitalBaseCents + utilidadNetaCents;

  // Clasificación NIF B-6 sobre hojas afectables (preserva suma exacta al centavo)
  const activoCirculante = activosAccs.filter((a) => getCodePrefixNumber(a) < 150);
  const activoNoCirculante = activosAccs.filter((a) => getCodePrefixNumber(a) >= 150);
  const totalActivoCircCents = computedAccounts
    .filter((a) => a.type === 'ACTIVO' && bsLeafIds.has(a.id) && getCodePrefixNumber(a) < 150)
    .reduce((s, a) => s + (a.nature === 'DEUDORA' ? 1 : -1) * toCents(a.finalBalance), 0);
  const totalActivoNoCircCents = totalActivoCents - totalActivoCircCents;

  const pasivoCortoPlazo = pasivosAccs.filter((a) => getCodePrefixNumber(a) < 250);
  const pasivoLargoPlazo = pasivosAccs.filter((a) => getCodePrefixNumber(a) >= 250);
  const totalPasivoCpCents = computedAccounts
    .filter((a) => a.type === 'PASIVO' && bsLeafIds.has(a.id) && getCodePrefixNumber(a) < 250)
    .reduce((s, a) => s + (a.nature === 'ACREEDORA' ? 1 : -1) * toCents(a.finalBalance), 0);
  const totalPasivoLpCents = totalPasivoCents - totalPasivoCpCents;

  const capitalLeafs = computedAccounts
    .filter((a) => a.type === 'CAPITAL' && bsLeafIds.has(a.id))
    .map(resolveCapitalRow)
    .filter((a): a is AccountWithBalance => a !== null);
  const capitalContribuido = capitalLeafs.filter((a) => !isCapitalGanadoAccount(a));
  const capitalGanado = capitalLeafs.filter((a) => isCapitalGanadoAccount(a));
  const totalCapContribCents = capitalContribuido.reduce(
    (s, a) => s + (a.nature === 'ACREEDORA' ? 1 : -1) * toCents(a.finalBalance),
    0
  );
  const totalCapGanadoCents = totalCapitalBaseCents - totalCapContribCents + utilidadNetaCents;

  const totalActivo = fromCents(totalActivoCents);
  const totalPasivo = fromCents(totalPasivoCents);
  const totalCapitalBase = fromCents(totalCapitalBaseCents);
  const utilidadNeta = fromCents(utilidadNetaCents);
  const totalPasivoMasCapital = fromCents(totalPasivoMasCapitalCents);

  return {
    company,
    ejercicio,
    periodo,
    closingMovementsByAccountId: periodo === 13 ? serializeClosingMovements(closingMap) : undefined,
    trialBalance: computedAccounts,
    totals,
    incomeStatement: {
      ingresos: buildScopedBucketRows(erSourceAccounts, 'INGRESOS', erLeafIds),
      totalIngresos: fromCents(ing.ytd),
      costos: buildScopedBucketRows(erSourceAccounts, 'COSTOS', erLeafIds),
      totalCostos: fromCents(cos.ytd),
      utilidadBruta: fromCents(utilidadBrutaCents),
      gastos: buildScopedBucketRows(erSourceAccounts, 'GASTOS', erLeafIds),
      totalGastos: fromCents(gas.ytd),
      utilidadOperativa: fromCents(utilidadOperativaCents),
      rifProductos: buildScopedBucketRows(erSourceAccounts, 'RIF_PRODUCTOS', erLeafIds),
      totalRifProductos: fromCents(rifProd.ytd),
      rifGastos: buildScopedBucketRows(erSourceAccounts, 'RIF_GASTOS', erLeafIds),
      totalRifGastos: fromCents(rifGas.ytd),
      rifNeto: fromCents(rifNetoCents),
      utilidadAntesImpuestos: fromCents(uaiCents),
      isrEjercicio: buildScopedBucketRows(erSourceAccounts, 'ISR', erLeafIds),
      totalIsr: fromCents(isr.ytd),
      utilidadNeta,
      isPreCloseP13,
      periodTotals: {
        totalIngresos: fromCents(ing.period),
        totalCostos: fromCents(cos.period),
        utilidadBruta: fromCents(pUtilidadBrutaCents),
        totalGastos: fromCents(gas.period),
        utilidadOperativa: fromCents(pUtilidadOperativaCents),
        totalRifProductos: fromCents(rifProd.period),
        totalRifGastos: fromCents(rifGas.period),
        rifNeto: fromCents(pRifNetoCents),
        utilidadAntesImpuestos: fromCents(pUaiCents),
        totalIsr: fromCents(isr.period),
        utilidadNeta: fromCents(pUtilidadNetaCents)
      }
    },
    balanceSheet: {
      activos: activosAccs,
      totalActivo,
      pasivos: pasivosAccs,
      totalPasivo,
      capital: capitalAccs,
      totalCapitalBase,
      utilidadEjercicio: utilidadNeta,
      totalPasivoMasCapital,
      isBalanced: Math.abs(totalActivoCents - totalPasivoMasCapitalCents) <= 1,
      nifB6: {
        activoCirculante,
        totalActivoCirculante: fromCents(totalActivoCircCents),
        activoNoCirculante,
        totalActivoNoCirculante: fromCents(totalActivoNoCircCents),
        pasivoCortoPlazo,
        totalPasivoCortoPlazo: fromCents(totalPasivoCpCents),
        pasivoLargoPlazo,
        totalPasivoLargoPlazo: fromCents(totalPasivoLpCents),
        capitalContribuido,
        totalCapitalContribuido: fromCents(totalCapContribCents),
        capitalGanado,
        totalCapitalGanado: fromCents(totalCapGanadoCents)
      }
    }
  };
}
