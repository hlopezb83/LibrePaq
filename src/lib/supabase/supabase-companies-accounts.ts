import { loadBankEligibility } from '../bank-registry';
import { deleteAccount } from './supabase-delete-account';
import { getRequiredSupabase, supabase } from '../supabase';
import { assertAccountingInvariant, normalizeAccountInitialBalance, toCents, validateAccountHierarchy } from '../../shared/accounting-engine';
import type { AccountType, AccountWithBalance } from '../../shared/types';
import { assertAccountHasNoMovementsInSupabase, assertNoLockedPeriodsInSupabase } from './supabase-accounts-guards';
import { propagateOpenAccountNameToMovements } from './supabase-accounts-helpers';
import { mapSupabaseCompany, mapSupabaseAccount } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';
import { catalogOperations, companies } from './supabase-company-operations';

export { mapSupabaseCompany, mapSupabaseAccount };

export const supabaseCompaniesAndAccounts = {
  ...companies,

  async getAccounts(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<AccountWithBalance[]> {
    if (!supabase) return [];

    if (year !== undefined && period !== undefined) {
      try {
        const report = await supabaseReportsAndDashboard.getReports(companyId, year, period);
        if (report?.trialBalance && report.trialBalance.length > 0) {
          return report.trialBalance;
        }
      } catch {
        // Fallback a cuentas base si la consulta de balanza falla
      }
    }

    const data = await fetchAllRows(async (from, to) =>
      getRequiredSupabase()
        .from('accounts')
        .select('*')
        .eq('company_id', companyId)
        .order('code', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return loadBankEligibility(companyId, data.map(mapSupabaseAccount));
  },

  async createAccount(payload: {
    companyId: string; code: string; name: string; parentCode: string | null;
    type: string; nature: string; level: number; isAffectable: boolean;
    satGroupCode: string; currency?: 'MXN' | 'USD'; initialBalance: number;
  }): Promise<{ id: string; code: string; name: string }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const cleanCode = payload.code.trim();
    const cleanParent = payload.parentCode?.trim() || null;
    const existingAccounts = await this.getAccounts(payload.companyId);
    const duplicate = existingAccounts.find((a) => a.code === cleanCode);
    assertAccountingInvariant(
      duplicate === undefined,
      'DUPLICATE_ACCOUNT_CODE',
      `Ya existe una cuenta con el código ${cleanCode}.`
    );

    const initialBalanceNum = normalizeAccountInitialBalance(Number(payload.initialBalance || 0), payload.type as AccountType);
    if (toCents(initialBalanceNum) !== 0) {
      await assertNoLockedPeriodsInSupabase(
        payload.companyId,
        'crear cuentas con saldo inicial distinto de cero'
      );
    }

    const hierarchy = validateAccountHierarchy(existingAccounts, cleanParent, cleanCode);
    const resolvedLevel = cleanParent ? hierarchy.level : payload.level;

    let affectableParentIdToDisable: string | null = null;
    if (cleanParent) {
      const parentAccount = existingAccounts.find((a) => a.code === cleanParent);
      if (parentAccount && parentAccount.isAffectable) {
        const { count: parentMovCount, error: parentMovErr } = await supabase
          .from('poliza_movements')
          .select('id', { count: 'exact', head: true })
          .eq('account_id', parentAccount.id);
        if (parentMovErr) throw new Error(parentMovErr.message);
        if ((parentMovCount && parentMovCount > 0) || toCents(parentAccount.initialBalance) !== 0) {
          throw new Error(
            `No se pueden crear subcuentas bajo la cuenta afectable ${parentAccount.code} porque ya tiene movimientos contables o saldo inicial registrados.`
          );
        }
        affectableParentIdToDisable = parentAccount.id;
      }
    }

    const id = `${payload.companyId}_${cleanCode}`;
    const currency = payload.currency === 'USD' ? 'USD' : 'MXN';
    const { error } = await supabase.from('accounts').insert({
      id, company_id: payload.companyId, code: cleanCode, name: payload.name.trim(),
      parent_code: cleanParent, type: payload.type, nature: payload.nature,
      level: resolvedLevel, is_affectable: payload.isAffectable,
      sat_group_code: payload.satGroupCode.trim(), currency, initial_balance: initialBalanceNum
    });
    if (error) throw new Error(error.message);

    if (affectableParentIdToDisable) {
      const { error: parentUpdErr } = await supabase
        .from('accounts')
        .update({ is_affectable: false })
        .eq('id', affectableParentIdToDisable);
      if (parentUpdErr) {
        await supabase.from('accounts').delete().eq('id', id);
        throw new Error(parentUpdErr.message);
      }
    }
    return { id, code: cleanCode, name: payload.name };
  },

  async updateAccount(
    accountId: string,
    payload: {
      name: string; satGroupCode: string; type: string;
      nature: string; currency?: 'MXN' | 'USD'; initialBalance: number;
    }
  ): Promise<{ updated: boolean }> {
    if (!supabase) return { updated: false };
    const { data: ex, error: readError } = await supabase
      .from('accounts')
      .select('company_id, name, initial_balance, nature, type, currency')
      .eq('id', accountId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!ex) return { updated: false };
    const isBalanceDiff = toCents(Number(ex.initial_balance || 0)) !== toCents(Number(payload.initialBalance || 0));
    const isNatureDiff = ex.nature !== payload.nature;
    const isTypeDiff = ex.type !== payload.type;
    const isCurrencyDiff = payload.currency !== undefined && String(ex.currency || 'MXN') !== payload.currency;
    if (isNatureDiff || isTypeDiff || isCurrencyDiff) {
      await assertAccountHasNoMovementsInSupabase(accountId);
    }
    if (isBalanceDiff || isNatureDiff || isTypeDiff || isCurrencyDiff) {
      await assertNoLockedPeriodsInSupabase(
        String(ex.company_id),
        'modificar el saldo inicial, naturaleza, rubro o moneda de cuentas'
      );
    }
    const cleanName = payload.name.trim();
    const normalizedInitBalance = normalizeAccountInitialBalance(
      Number(payload.initialBalance || 0),
      payload.type as AccountType
    );
    const { data: changed, error } = await supabase.from('accounts').update({
      name: cleanName, sat_group_code: payload.satGroupCode.trim(),
      nature: payload.nature, type: payload.type,
      ...(payload.currency !== undefined ? { currency: payload.currency } : {}),
      initial_balance: normalizedInitBalance
    }).eq('id', accountId).eq('company_id', ex.company_id).select('id');
    if (error) throw new Error(error.message);
    if (changed?.length !== 1 || changed[0]?.id !== accountId) return { updated: false };
    const nameChanged = String(ex.name ?? '').trim() !== cleanName;
    if (nameChanged && ex.company_id) {
      await propagateOpenAccountNameToMovements(supabase, String(ex.company_id), accountId, cleanName);
    }
    return { updated: true };
  },

  deleteAccount,
  ...catalogOperations,
};
