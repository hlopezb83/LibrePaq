import { bankEligible, bankRegistryEnabled } from '../bank-registry';
import type { Account } from '../types';

/** En local se exige una elección del operador. Sólo el padrón puede acreditar un banco. */
export function bankChoiceRequired(accounts: readonly Account[]) {
  return bankRegistryEnabled(accounts) || accounts.some(account => account.bankChoiceRequired);
}

export function selectableBank(account: Account, day?: string) {
  const local = account.bankChoiceRequired && account.bankEligibility === undefined;
  return (account.bankEligibility === 'verified' || local) &&
    !/^102[.-]01[.-]00[12]$/.test(account.code.trim()) && bankEligible(account, day);
}
