import { getCurrentFiscalPeriod, getLastDateForPeriod, getTodayLocalIso, parseCalendarDate } from '../date-utils';
import type { Account } from '../types/core.types';
import type { InventoryMethod } from '../types/cost-of-sales.types';
import { AccountingInvariantError, assertAccountingInvariant } from './invariants-and-math';

export function resolveCostOfSalesAccount(accounts: readonly Account[]): Account {
  const affectable = accounts.filter((a) => a.isAffectable);
  assertAccountingInvariant(
    affectable.length > 0,
    'EMPTY_CATALOG',
    'El catálogo de cuentas no tiene cuentas afectables.'
  );

  const match =
    affectable.find((a) => a.code === '501-01-001') ??
    affectable.find((a) => a.code.startsWith('501-')) ??
    affectable.find((a) => (a.satGroupCode ?? '').startsWith('501')) ??
    affectable.find((a) => a.type === 'COSTOS');

  assertAccountingInvariant(
    match !== undefined,
    'COST_ACCOUNT_NOT_FOUND',
    'No se encontró cuenta afectable de Costo de Ventas (501-01-001 o tipo COSTOS).'
  );
  return match;
}

export function resolveInventoryOrPurchasesAccount(
  accounts: readonly Account[],
  costAcc: Account,
  method?: InventoryMethod
): Account {
  const affectable = accounts.filter((a) => a.isAffectable);
  const invMatch =
    affectable.find((a) => a.code === '115-01-001') ??
    affectable.find((a) => a.code.startsWith('115-') || (a.satGroupCode ?? '').startsWith('115'));

  const match =
    invMatch ??
    (method === 'ANALITICO'
      ? undefined
      : affectable.find((a) => a.code.startsWith('502-') || (a.satGroupCode ?? '').startsWith('502')) ??
        affectable.find((a) => a.id !== costAcc.id && (a.code.startsWith('501') || (a.satGroupCode ?? '').startsWith('501'))));

  if (!match) {
    throw new AccountingInvariantError(
      'INVENTORY_ACCOUNT_NOT_FOUND',
      method === 'ANALITICO'
        ? 'El método Analítico requiere una cuenta afectable de Inventarios (115-*).'
        : 'No se encontró cuenta de Inventarios (115-*) o Compras (502-* / 501-*) distinta a Costo de Ventas.'
    );
  }
  return match;
}

export function resolveCdmxPolizaDate(year: number, period: number, explicitFecha?: string): string {
  if (explicitFecha && explicitFecha.trim().length > 0) {
    return parseCalendarDate(explicitFecha, year, period).isoDate;
  }
  const current = getCurrentFiscalPeriod();
  if (current.year === year && current.period === period) {
    return getTodayLocalIso();
  }
  return getLastDateForPeriod(year, period);
}
