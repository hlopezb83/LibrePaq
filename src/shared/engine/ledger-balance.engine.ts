import { parseCalendarDate } from '../date-utils';
import type { AccountLedgerEntry, AccountLedgerResponse, AccountNature, AccountWithBalance, Poliza } from '../types';
import { fromCents, toCents } from './invariants-and-math';

export interface ProgressiveLedgerEntryInput {
  movementId: string;
  periodo?: number | null;
  fecha: string;
  folioPoliza: number;
  cargo: number;
  abono: number;
}

/**
 * Ordena movimientos de auxiliar cronológicamente por periodo, fecha, folio y movementId.
 */
function sortLedgerEntriesChronologically<T extends ProgressiveLedgerEntryInput>(
  entries: readonly T[]
): T[] {
  return [...entries].sort((a, b) => {
    const perCmp = Number(a.periodo ?? 0) - Number(b.periodo ?? 0);
    if (perCmp !== 0) return perCmp;
    const dateCmp = String(a.fecha).localeCompare(String(b.fecha));
    if (dateCmp !== 0) return dateCmp;
    const folioCmp = Number(a.folioPoliza) - Number(b.folioPoliza);
    return folioCmp !== 0 ? folioCmp : String(a.movementId).localeCompare(String(b.movementId));
  });
}

/**
 * Calcula en centavos exactos el saldo progresivo de un auxiliar contable y los totales
 * de cargos, abonos y saldo final según la naturaleza (DEUDORA / ACREEDORA) de la cuenta.
 */
export function computeProgressiveLedgerEntries<T extends ProgressiveLedgerEntryInput>(params: {
  initialBalance: number;
  nature: AccountNature;
  entries: readonly T[];
  sortChronologically?: boolean;
  roundAmounts?: boolean;
}): {
  entries: Array<T & { runningBalance: number }>;
  totalCharges: number;
  totalCredits: number;
  finalBalance: number;
} {
  const ordered = params.sortChronologically
    ? sortLedgerEntriesChronologically(params.entries)
    : params.entries;
  let runningCents = toCents(params.initialBalance);
  let totalChargesCents = 0;
  let totalCreditsCents = 0;
  const isDeudora = params.nature === 'DEUDORA';

  const entries = ordered.map((e) => {
    const cargoCents = toCents(e.cargo);
    const abonoCents = toCents(e.abono);
    totalChargesCents += cargoCents;
    totalCreditsCents += abonoCents;
    runningCents += isDeudora ? cargoCents - abonoCents : abonoCents - cargoCents;
    const entry = { ...e, runningBalance: fromCents(runningCents) };
    if (params.roundAmounts) {
      entry.cargo = fromCents(cargoCents);
      entry.abono = fromCents(abonoCents);
    }
    return entry;
  });

  return {
    entries,
    totalCharges: fromCents(totalChargesCents),
    totalCredits: fromCents(totalCreditsCents),
    finalBalance: fromCents(runningCents)
  };
}

interface LedgerPeriod {
  account: AccountWithBalance;
  ejercicio: number;
  periodo: number;
  isRange: boolean;
  finalBalance: number;
  sortChronologically?: boolean;
  roundAmounts?: boolean;
}

export function buildAccountLedger(
  { account, ejercicio, periodo, isRange, finalBalance, sortChronologically = true, roundAmounts = true }: LedgerPeriod,
  movements?: readonly Omit<AccountLedgerEntry, 'runningBalance'>[]
): AccountLedgerResponse {
  const initialBalance = account.initialBalanceComputed;
  // Sin subcuentas afectables, el auxiliar queda en cero aunque la balanza tenga saldos.
  const calculated = movements && computeProgressiveLedgerEntries({
    initialBalance, nature: account.nature, entries: movements, sortChronologically, roundAmounts
  });
  return {
    account, ejercicio, periodo, initialBalance,
    totalCharges: !calculated ? 0 : isRange ? calculated.totalCharges : account.periodCharges,
    totalCredits: !calculated ? 0 : isRange ? calculated.totalCredits : account.periodCredits,
    finalBalance,
    entries: calculated?.entries ?? []
  };
}

/**
 * Descuenta movimientos posteriores a `asOfIso` de la balanza para alinear saldos
 * de cuentas filtradas por prefijo (por defecto 105* Clientes y 201* Proveedores) a la fecha de corte.
 */
export function rollbackPostCutoffAccountBalances(
  trialBalance: readonly AccountWithBalance[],
  polizas: readonly Poliza[],
  asOfIso: string,
  accountPrefixes: readonly string[] = ['105', '201']
): AccountWithBalance[] {
  const cutoff = parseCalendarDate(asOfIso).isoDate;
  const futurePolizas = polizas.filter((p) => parseCalendarDate(p.fecha).isoDate > cutoff);
  if (futurePolizas.length === 0) return [...trialBalance];

  const deltaByAccId = new Map<string, { cargoCents: number; abonoCents: number }>();
  for (const pol of futurePolizas) {
    for (const mov of pol.movements) {
      if (!accountPrefixes.some((prefix) => mov.accountCode.startsWith(prefix))) continue;
      const cur = deltaByAccId.get(mov.accountId) ?? { cargoCents: 0, abonoCents: 0 };
      cur.cargoCents += toCents(mov.cargo);
      cur.abonoCents += toCents(mov.abono);
      deltaByAccId.set(mov.accountId, cur);
    }
  }
  if (deltaByAccId.size === 0) return [...trialBalance];

  return trialBalance.map((acc) => {
    const delta = deltaByAccId.get(acc.id);
    if (!delta) return acc;
    const netDeltaCents =
      acc.nature === 'DEUDORA'
        ? delta.cargoCents - delta.abonoCents
        : delta.abonoCents - delta.cargoCents;
    return {
      ...acc,
      periodCharges: fromCents(Math.max(0, toCents(acc.periodCharges) - delta.cargoCents)),
      periodCredits: fromCents(Math.max(0, toCents(acc.periodCredits) - delta.abonoCents)),
      finalBalance: fromCents(toCents(acc.finalBalance) - netDeltaCents)
    };
  });
}
