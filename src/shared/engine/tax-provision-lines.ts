import type { Account, AccountWithBalance } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';

export interface Iva118SubaccountSlot {
  account: Account;
  remainingCents: number;
}

export function pushMov(
  movements: AutoPolizaMovementDraft[], acc: Account, referencia: string,
  concepto: string, cargoCents: number, abonoCents: number
): void {
  movements.push({
    accountId: acc.id, accountCode: acc.code, accountName: acc.name,
    referencia, concepto, cargo: fromCents(cargoCents), abono: fromCents(abonoCents)
  });
}

export function resolveIvaCobradoAccounts(accounts: readonly Account[]): Account[] {
  const matched = accounts.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '208.02' || a.code.startsWith('208-02')) return false;
    return (
      sat === '208.01' || sat.startsWith('208.01') || a.code.startsWith('208-01') ||
      (sat.startsWith('208') && a.name.toLowerCase().includes('iva'))
    );
  });
  return matched.length > 0 ? matched : [resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO')];
}

export function resolveIvaPagadoAccounts(accounts: readonly Account[]): Account[] {
  const matched = accounts.filter((a) => {
    if (!a.isAffectable) return false;
    const sat = (a.satGroupCode ?? '').trim();
    if (sat === '118.03' || a.code.startsWith('118-03')) return false;
    return (
      sat === '118.01' || sat === '118.02' || sat.startsWith('118.01') || sat.startsWith('118.02') ||
      a.code.startsWith('118-01') || a.code.startsWith('118-02') ||
      (sat.startsWith('118') && a.name.toLowerCase().includes('iva'))
    );
  });
  return matched.length > 0 ? matched : [resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_PAGADO')];
}

export function push208Subaccounts(
  movements: AutoPolizaMovementDraft[],
  cobradoAccounts: readonly (Account | AccountWithBalance)[],
  fallbackAcc: Account,
  ivaCobradoCents: number,
  referencia: string
): void {
  if (ivaCobradoCents <= 0) return;
  const label = 'Cancelación mensual de IVA Trasladado Cobrado';
  const slots = cobradoAccounts
    .map((a) => {
      const bal = a as Account & Partial<AccountWithBalance>;
      const avail = typeof bal.finalBalance === 'number' ? Math.max(0, toCents(bal.finalBalance)) : 0;
      return { account: a, avail };
    })
    .filter((s) => s.avail > 0);
  if (slots.length === 0) {
    pushMov(movements, fallbackAcc, referencia, label, ivaCobradoCents, 0);
    return;
  }
  let rem = ivaCobradoCents;
  for (const s of slots) {
    if (rem <= 0) break;
    const amt = Math.min(rem, s.avail);
    if (amt <= 0) continue;
    rem -= amt;
    pushMov(movements, s.account, referencia, label, amt, 0);
  }
  if (rem > 0) pushMov(movements, fallbackAcc, referencia, label, rem, 0);
}

export function credit118Subaccounts(
  movements: AutoPolizaMovementDraft[],
  slots: Iva118SubaccountSlot[],
  fallbackAcc: Account,
  desiredCents: number,
  enforceCap: boolean,
  referencia: string,
  concepto118: string
): number {
  if (desiredCents <= 0) return 0;
  if (!enforceCap) {
    pushMov(movements, fallbackAcc, referencia, concepto118, 0, desiredCents);
    return desiredCents;
  }
  let rem = desiredCents;
  let totalCredited = 0;
  for (const slot of slots) {
    if (rem <= 0) break;
    const creditCents = Math.min(rem, slot.remainingCents);
    if (creditCents <= 0) continue;
    slot.remainingCents -= creditCents;
    rem -= creditCents;
    totalCredited += creditCents;
    pushMov(movements, slot.account, referencia, concepto118, 0, creditCents);
  }
  return totalCredited;
}

export function push118WithCap(
  movements: AutoPolizaMovementDraft[],
  accIvaPagado: Account,
  _accIvaPendiente: Account | null,
  desiredCents: number,
  remaining118Ref: { cents: number },
  referencia: string,
  concepto118: string,
  _concepto119?: string
): number {
  if (desiredCents <= 0) return 0;
  const credit118 = Math.min(desiredCents, remaining118Ref.cents);
  remaining118Ref.cents -= credit118;
  if (credit118 > 0) pushMov(movements, accIvaPagado, referencia, concepto118, 0, credit118);
  return credit118;
}
