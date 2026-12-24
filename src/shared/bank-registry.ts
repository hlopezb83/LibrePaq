import { parseCalendarDate } from './date-utils';
import type { Account } from './types';

type BankCode = Pick<Account, 'code' | 'satGroupCode' | 'bankRegistered'> & Partial<Pick<Account, 'parentCode'>>;
const bankGroup = /^102(?:[.-]|$)/;

export function isBankAccount(a: BankCode) {
  return a.bankRegistered === true || bankGroup.test(a.code.trim()) || bankGroup.test(a.satGroupCode?.trim()) ||
    bankGroup.test(a.parentCode?.trim() ?? '');
}

export function bankRegistryEnabled(accounts: readonly Pick<Account, 'bankEligibility'>[]) {
  return accounts.some(a => a.bankEligibility !== undefined);
}

export function bankEligible(a: Account, day?: string) {
  if (a.type !== 'ACTIVO' || !a.isAffectable || !isBankAccount(a)) return false;
  if (a.bankEligibility === undefined && !a.bankChoiceRequired) return true;
  if ((a.bankEligibility !== undefined && a.bankEligibility !== 'verified') || /^102[.-]01[.-]00[12]$/.test(a.code.trim())) return false;
  if (day === undefined) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && parseCalendarDate(day).isoDate === day && (!a.bankValidFrom || day >= a.bankValidFrom) &&
    (!a.bankValidTo || day <= a.bankValidTo);
}
