import { normalizeAccountInitialBalance } from '../../shared/accounting-engine';
import type { AccountFields } from '../../shared/types/chart.types';

export interface SaveCatalogoAccountInput extends AccountFields {
  editingAccountId: string | null;
  parentCode: string;
}

export function buildUpdateCatalogoAccountPayload(input: SaveCatalogoAccountInput): Pick<
  AccountFields, 'name' | 'satGroupCode' | 'type' | 'nature' | 'currency' | 'initialBalance'
> {
  return {
    name: input.name,
    satGroupCode: input.satGroupCode,
    type: input.type,
    nature: input.nature,
    currency: input.currency,
    initialBalance: normalizeAccountInitialBalance(input.initialBalance, input.type)
  };
}

export function buildCreateCatalogoAccountPayload(input: SaveCatalogoAccountInput): AccountFields {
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
