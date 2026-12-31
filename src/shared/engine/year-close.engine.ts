import { isPnlAccount } from './financial-reports-classification';
import type { AccountWithBalance } from '../types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import {
  assertAccountingInvariant,
  fromCents,
  toCents,
  validateDoubleEntryMovements
} from './invariants-and-math';

export interface YearCloseMovementDraft {
  accountId: string;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
}

/**
 * Construye la póliza de cierre anual (Periodo 13) saldando cuentas de resultados
 * y traspasando la utilidad o pérdida neta a Resultado del Ejercicio.
 */
export function buildYearCloseMovements(
  tb13: readonly AccountWithBalance[],
  ejercicio: number,
  balanceField: 'finalBalance' | 'initialBalanceComputed'
): { movements: YearCloseMovementDraft[]; utilidadTraspasada: number } {
  const resultAccounts = tb13.filter(
    (a) =>
      a.isAffectable &&
      isPnlAccount(a) &&
      Math.abs(toCents(a[balanceField])) >= 1
  );

  assertAccountingInvariant(
    resultAccounts.length > 0,
    'ALREADY_CLOSED_YEAR',
    'Las cuentas de resultados (Ingresos, Costos y Gastos) ya están saldadas en $0.00.'
  );

  const capitalResultAcc = resolveFiscalAccount([...tb13], 'RESULTADO_DEL_EJERCICIO');
  const lossResultAcc =
    tb13.find((a) => a.code === '305-02-001' && a.isAffectable) ??
    tb13.find((a) => a.satGroupCode === '305.02' && a.isAffectable) ??
    capitalResultAcc;
  const movements: YearCloseMovementDraft[] = [];
  let sumCargosCents = 0;
  let sumAbonosCents = 0;

  for (const acc of resultAccounts) {
    const balCents = toCents(acc[balanceField]);
    const isCreditor = acc.nature === 'ACREEDORA';
    const cargoCents = isCreditor
      ? (balCents > 0 ? balCents : 0)
      : (balCents < 0 ? Math.abs(balCents) : 0);
    const abonoCents = isCreditor
      ? (balCents < 0 ? Math.abs(balCents) : 0)
      : (balCents > 0 ? balCents : 0);

    movements.push({
      accountId: acc.id,
      accountCode: acc.code,
      accountName: acc.name,
      referencia: 'CIERRE-13',
      concepto: `Cancelación anual de cuenta de ${isCreditor ? 'ingresos' : 'egresos'} ${acc.code}`,
      cargo: fromCents(cargoCents),
      abono: fromCents(abonoCents)
    });
    sumCargosCents += cargoCents;
    sumAbonosCents += abonoCents;
  }

  const netDiffCents = sumCargosCents - sumAbonosCents;
  if (netDiffCents !== 0) {
    const targetCloseAcc = netDiffCents < 0 ? lossResultAcc : capitalResultAcc;
    movements.push({
      accountId: targetCloseAcc.id,
      accountCode: targetCloseAcc.code,
      accountName: targetCloseAcc.name,
      referencia: 'CIERRE-13',
      concepto:
        netDiffCents < 0
          ? `Traspaso de Pérdida del Ejercicio ${ejercicio}`
          : `Traspaso a Resultado del Ejercicio ${ejercicio}`,
      cargo: netDiffCents < 0 ? fromCents(Math.abs(netDiffCents)) : 0,
      abono: netDiffCents > 0 ? fromCents(netDiffCents) : 0
    });
  }

  const accountsById = new Map(tb13.map((a) => [a.id, a]));
  validateDoubleEntryMovements(movements, accountsById);
  return {
    movements,
    utilidadTraspasada: fromCents(netDiffCents)
  };
}
