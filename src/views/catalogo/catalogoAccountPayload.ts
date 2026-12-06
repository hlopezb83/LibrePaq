import { normalizeAccountInitialBalance } from '../../shared/accounting-engine';
import type { AccountNature, AccountType } from '../../shared/types';

export interface SaveCatalogoAccountInput {
  editingAccountId: string | null;
  companyId: string;
  code: string;
  name: string;
  parentCode: string;
  type: AccountType;
  nature: AccountNature;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency: 'MXN' | 'USD';
  initialBalance: number;
}

export function buildUpdateCatalogoAccountPayload(input: SaveCatalogoAccountInput): {
  name: string;
  satGroupCode: string;
  type: AccountType;
  nature: AccountNature;
  currency: 'MXN' | 'USD';
  initialBalance: number;
} {
  return {
    name: input.name,
    satGroupCode: input.satGroupCode,
    type: input.type,
    nature: input.nature,
    currency: input.currency,
    initialBalance: normalizeAccountInitialBalance(input.initialBalance, input.type)
  };
}

export function buildCreateCatalogoAccountPayload(input: SaveCatalogoAccountInput): {
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType;
  nature: AccountNature;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency: 'MXN' | 'USD';
  initialBalance: number;
} {
  return {
    companyId: input.companyId,
    code: input.code,
    name: input.name,
    parentCode: input.parentCode || null,
    type: input.type,
    nature: input.nature,
    level: input.level,
    isAffectable: input.level === 1 ? false : input.level >= 3 ? true : input.isAffectable,
    satGroupCode: input.satGroupCode,
    currency: input.currency,
    initialBalance: normalizeAccountInitialBalance(input.initialBalance, input.type)
  };
}
