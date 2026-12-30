import type { Account, AccountNature, AccountType } from '../types';

export type SeedAccount = Omit<Account, 'id' | 'companyId'>;

export function seedAccount(type: AccountType, nature: AccountNature) {
  return (
    code: string,
    name: string,
    parentCode: string | null,
    level: number,
    isAffectable: boolean,
    satGroupCode: string,
    initialBalance = 0
  ): SeedAccount => ({
    code, name, parentCode, type, nature, level, isAffectable, satGroupCode,
    currency: 'MXN',
    initialBalance
  });
}
