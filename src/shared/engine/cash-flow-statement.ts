import type { AccountWithBalance } from '../types';
import type { CashFlowLineItem, CashFlowStatementData } from '../types/extended-statements.types';
import { classifyPnlBucket } from './financial-reports-helpers';
import { fromCents, toCents } from './invariants-and-math';
import { type AccountPair, getSatPrefixNum, isDepreciationExpense, resolveEquityBucket, lineIfNonZero, isIsrPorPagarAcc } from './extended-statement-accounts';

export function buildCashFlowStatement(
  pairs: readonly AccountPair[],
  currentLeaves: readonly AccountWithBalance[],
  utilidadNetaFlowCents: number,
  priorYearNetIncomeCarryCents: number,
  useComparativeOpening: boolean,
  assetSaleResultCents = 0
): CashFlowStatementData {
  const acc = { cashBegin: 0, cashEnd: 0, clientes: 0, inv: 0, actCirc: 0, prov: 0, pasCirc: 0, isrPorPagar: 0, af: 0, noCirc: 0, depAc: 0, deudaLp: 0, capSoc: 0, capOtr: 0 };
  for (const { sample, beginCents, endCents } of pairs) {
    const d = endCents - beginCents;
    const p = getSatPrefixNum(sample);
    if (sample.type === 'ACTIVO') {
      if (p === 101 || p === 102 || p === 103) { acc.cashBegin += beginCents; acc.cashEnd += endCents; }
      else if (p === 105) acc.clientes += d;
      else if (p === 115) acc.inv += d;
      else if (p === 171 || p === 172 || p === 173) acc.depAc += -d;
      else if (p >= 151 && p <= 179) acc.af += d;
      else if (p >= 180 && p <= 199) acc.noCirc += d;
      else acc.actCirc += d;
    } else if (sample.type === 'PASIVO') {
      if (p === 201) acc.prov += d;
      else if (p >= 250 && p <= 299) acc.deudaLp += d;
      else if (isIsrPorPagarAcc(sample)) acc.isrPorPagar += d;
      else acc.pasCirc += d;
    } else if (sample.type === 'CAPITAL') {
      if (resolveEquityBucket(sample) === 'capitalSocial') acc.capSoc += d;
      else acc.capOtr += d;
    }
  }
  const isrProvisionCents = currentLeaves.reduce((sum, a) => {
    if ((a.type !== 'INGRESOS' && a.type !== 'COSTOS' && a.type !== 'GASTOS') || classifyPnlBucket(a) !== 'ISR') return sum;
    const sign = a.nature === 'DEUDORA' ? 1 : -1;
    return sum + sign * (toCents(a.finalBalance) - (useComparativeOpening ? 0 : toCents(a.initialBalanceComputed)));
  }, 0);
  const separateIsrFlow = isrProvisionCents !== 0 || acc.isrPorPagar < 0;
  if (!separateIsrFlow) acc.pasCirc += acc.isrPorPagar;
  const uaiFlowCents = separateIsrFlow ? utilidadNetaFlowCents + isrProvisionCents : utilidadNetaFlowCents;
  const isrPaidCents = separateIsrFlow ? isrProvisionCents - acc.isrPorPagar : 0;

  const deprGasto = currentLeaves.reduce((sum, a) => (
    isDepreciationExpense(a) ? sum + toCents(a.finalBalance) - (useComparativeOpening ? 0 : toCents(a.initialBalanceComputed)) : sum
  ), 0);
  const depreciation = deprGasto !== 0 ? deprGasto : Math.max(0, acc.depAc);
  const ajustesPartidasVirtuales: CashFlowLineItem[] = deprGasto !== 0
    ? [{ code: '601-01-006', label: 'Depreciación y amortización del periodo', amount: fromCents(deprGasto), satReference: 'NIF B-2 / 601-01-006' }]
    : lineIfNonZero('171', 'Depreciación acumulada del periodo (ajuste virtual)', depreciation, 'SAT 171');
  // Ronda 16 (P1-12): utilidad/pérdida en venta de activos no es flujo operativo; su producto va a Inversión.
  if (assetSaleResultCents !== 0) ajustesPartidasVirtuales.push(...lineIfNonZero('ENAJ', '(Utilidad) / Pérdida en venta de activos fijos', -assetSaleResultCents, 'NIF B-2 / Art. 31 LISR'));
  const virtualTotal = depreciation - assetSaleResultCents;
  const deprResidual = acc.depAc - depreciation;

  const cambiosCapitalTrabajo = [
    ...lineIfNonZero('105', 'Variación en Clientes y Cuentas por Cobrar', -acc.clientes, 'SAT 105'),
    ...lineIfNonZero('115', 'Variación en Inventarios', -acc.inv, 'SAT 115'),
    ...lineIfNonZero('113/118', 'Otros Activos Circulantes e Impuestos a Favor', -acc.actCirc, 'SAT 107-119'),
    ...lineIfNonZero('201', 'Variación en Proveedores', acc.prov, 'SAT 201'),
    ...lineIfNonZero('205/213/216', 'Impuestos, Acreedores y Retenciones por Pagar', acc.pasCirc, 'SAT 205-216')
  ];
  const wcTotal = -acc.clientes - acc.inv - acc.actCirc + acc.prov + acc.pasCirc;
  const flujoOp = uaiFlowCents + virtualTotal + wcTotal - isrPaidCents;
  const isrPaidLines: CashFlowLineItem[] = separateIsrFlow
    ? [{ code: 'ISR_PAG', label: '(-) Impuestos a la utilidad pagados', amount: fromCents(-isrPaidCents), satReference: isrProvisionCents !== 0 ? `NIF B-2 §46 | Prov. ISR $${fromCents(isrProvisionCents).toFixed(2)}` : 'NIF B-2 §46' }]
    : [];

  const actividadesInversion = [
    ...lineIfNonZero('15x', 'Adquisición / Baja de Activos Fijos e Inversiones', -acc.af, 'SAT 151-179'),
    ...lineIfNonZero('171/18x', 'Otros Activos No Circulantes y Bajas de Depreciación', -acc.noCirc + deprResidual, 'SAT 171/18x'),
    ...lineIfNonZero('ENAJ', 'Utilidad / (Pérdida) contable por enajenación de activos fijos (producto de la venta)', assetSaleResultCents, 'NIF B-2')
  ];
  const flujoInv = -acc.af - acc.noCirc + deprResidual + assetSaleResultCents;

  const equityOtherCash = acc.capOtr - priorYearNetIncomeCarryCents;
  const actividadesFinanciamiento = [
    ...lineIfNonZero('25x', 'Obtención / Amortización de Deuda a Largo Plazo', acc.deudaLp, 'SAT 250-299'),
    ...lineIfNonZero('301', 'Aportaciones / Reembolsos de Capital Social', acc.capSoc, 'SAT 301'),
    ...lineIfNonZero('303/304', 'Dividendos y Otros Movimientos de Capital', equityOtherCash, 'SAT 303-304')
  ];
  const flujoFin = acc.deudaLp + acc.capSoc + equityOtherCash;
  const variacion = flujoOp + flujoInv + flujoFin;
  const diff = fromCents(variacion - (acc.cashEnd - acc.cashBegin));
  return {
    utilidadNeta: fromCents(utilidadNetaFlowCents),
    ajustesPartidasVirtuales, totalPartidasVirtuales: fromCents(virtualTotal),
    cambiosCapitalTrabajo, totalCambiosCapitalTrabajo: fromCents(wcTotal),
    actividadesOperacion: [{ code: 'UAI', label: 'Utilidad (o Pérdida) antes de Impuestos a la Utilidad (UAI)', amount: fromCents(uaiFlowCents), satReference: 'NIF B-2 §44 / B-3' }, ...ajustesPartidasVirtuales, ...cambiosCapitalTrabajo, ...isrPaidLines],
    flujoNetoOperacion: fromCents(flujoOp),
    actividadesInversion, flujoNetoInversion: fromCents(flujoInv),
    actividadesFinanciamiento, flujoNetoFinanciamiento: fromCents(flujoFin),
    variacionNetaEfectivo: fromCents(variacion),
    efectivoInicial: fromCents(acc.cashBegin), efectivoFinal: fromCents(acc.cashEnd),
    diferenciaReconciliacion: diff, isReconciled: Math.abs(diff) < 0.05
  };
}
