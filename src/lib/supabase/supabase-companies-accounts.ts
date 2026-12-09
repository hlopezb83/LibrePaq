import { getRequiredSupabase, isCiMockRpcFallbackError, supabase } from '../supabase';
import { assertAccountingInvariant, normalizeAccountInitialBalance, toCents, validateAccountHierarchy } from '../../shared/accounting-engine';
import type { AccountType, AccountWithBalance, Company } from '../../shared/types';
import {
  assertAccountHasNoBankLinesInSupabase,
  assertAccountHasNoMovementsInSupabase,
  assertNoLockedPeriodsInSupabase
} from './supabase-accounts-guards';
import {
  deleteCompanyFallbackInSupabase,
  propagateOpenAccountNameToMovements
} from './supabase-accounts-helpers';
import {
  checkCatalogReplaceEligibilityInSupabase,
  replaceCompanyCatalogInSupabase,
  type ReplaceCatalogRowInput
} from './supabase-catalog-replace';
import { mapSupabaseCompany, mapSupabaseAccount } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import {
  createCompanyWithSeedInSupabase,
  type CreateCompanyPayloadInput
} from './supabase-company-seeder';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';

export { mapSupabaseCompany, mapSupabaseAccount };

export const supabaseCompaniesAndAccounts = {
  async getCompanies(): Promise<Company[]> {
    if (!supabase) return [];
    const { data: authData } = await supabase.auth.getUser();
    const currentUser = authData?.user;

    let query = supabase.from('companies').select('*').order('created_at', { ascending: true });
    if (!currentUser?.id) {
      query = query.or('user_id.is.null,user_id.eq.demo');
    }

    let { data, error } = await query;
    if (error && error.message?.includes('user_id')) {
      const fallback = await supabase.from('companies').select('*').order('created_at', { ascending: true });
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      console.error('[Supabase] Error al consultar empresas:', error);
      throw new Error(`[Supabase Error ${error.code || 'UNKNOWN'}]: ${error.message}`);
    }

    // Al entrar un usuario nuevo se aprovisiona su Workspace vacío (sin crear empresas falsas automáticamente)
    return (data || []).map(mapSupabaseCompany);
  },

  async createCompany(payload: CreateCompanyPayloadInput): Promise<Company> {
    if (!supabase) throw new Error('Supabase no está configurado');
    return createCompanyWithSeedInSupabase(supabase, payload);
  },

  async updateCompany(
    companyId: string,
    payload: { name: string; rfc: string; regimenFiscal: string; codigoPostal: string }
  ): Promise<Company> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase
      .from('companies')
      .update({
        name: payload.name.trim(), rfc: payload.rfc.trim().toUpperCase(),
        regimen_fiscal: payload.regimenFiscal.trim(), codigo_postal: payload.codigoPostal.trim()
      })
      .eq('id', companyId).select().single();
    if (error) throw new Error(error.message);
    return mapSupabaseCompany(data);
  },

  async deleteCompany(companyId: string): Promise<{ deleted: boolean }> {
    if (!supabase) return { deleted: false };
    const existing = await this.getCompanies();
    if (existing.length <= 1 && existing.some((c) => c.id === companyId)) {
      throw new Error('Debe existir al menos una empresa activa en el sistema.');
    }

    const { error: rpcError } = await supabase.rpc('delete_company_cascade', { company_id_param: companyId });
    if (!rpcError) return { deleted: true };

    if (!isCiMockRpcFallbackError(rpcError)) {
      throw new Error(rpcError.message || 'Error al eliminar empresa en Supabase.');
    }

    await deleteCompanyFallbackInSupabase(supabase, companyId);
    return { deleted: true };
  },

  async updateCompanyPeriod(
    companyId: string,
    currentYear: number,
    currentPeriod: number
  ): Promise<Company> {
    if (!supabase) throw new Error('Supabase no disponible');
    assertAccountingInvariant(
      Number.isInteger(currentYear) && currentYear >= 2000 && currentYear <= 2100,
      'INVALID_FISCAL_YEAR',
      'El ejercicio fiscal debe estar entre 2000 y 2100.'
    );
    assertAccountingInvariant(
      Number.isInteger(currentPeriod) && currentPeriod >= 1 && currentPeriod <= 13,
      'INVALID_FISCAL_PERIOD',
      'El periodo fiscal debe estar entre 1 y 13.'
    );
    const { data, error } = await supabase
      .from('companies')
      .update({
        current_year: currentYear,
        current_period: currentPeriod
      })
      .eq('id', companyId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return mapSupabaseCompany(data);
  },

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
    return data.map(mapSupabaseAccount);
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
    const { data: ex } = await supabase
      .from('accounts')
      .select('company_id, name, initial_balance, nature, type, currency')
      .eq('id', accountId)
      .maybeSingle();
    if (ex) {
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
    }
    const cleanName = payload.name.trim();
    const normalizedInitBalance = normalizeAccountInitialBalance(
      Number(payload.initialBalance || 0),
      payload.type as AccountType
    );
    const { error } = await supabase.from('accounts').update({
      name: cleanName, sat_group_code: payload.satGroupCode.trim(),
      nature: payload.nature, type: payload.type,
      ...(payload.currency !== undefined ? { currency: payload.currency } : {}),
      initial_balance: normalizedInitBalance
    }).eq('id', accountId);
    if (error) throw new Error(error.message);
    const nameChanged = ex ? String(ex.name ?? '').trim() !== cleanName : true;
    if (nameChanged && ex?.company_id) {
      await propagateOpenAccountNameToMovements(supabase, String(ex.company_id), accountId, cleanName);
    }
    return { updated: true };
  },

  async deleteAccount(accountId: string): Promise<{ deleted: boolean; hasMovements?: boolean }> {
    if (!supabase) return { deleted: false, hasMovements: false };
    const { count: movCount } = await supabase.from('poliza_movements').select('id', { count: 'exact', head: true }).eq('account_id', accountId);
    if (movCount && movCount > 0) return { deleted: false, hasMovements: true };

    await assertAccountHasNoBankLinesInSupabase(accountId);

    const { data: acc } = await supabase
      .from('accounts')
      .select('code, company_id, initial_balance')
      .eq('id', accountId)
      .maybeSingle();
    if (acc) {
      await assertNoLockedPeriodsInSupabase(String(acc.company_id), 'eliminar cuentas');
      if (toCents(Number(acc.initial_balance ?? 0)) !== 0) {
        throw new Error(
          `No se puede eliminar la cuenta ${acc.code} porque tiene saldo inicial distinto de cero.`
        );
      }
      const { count: childCount } = await supabase
        .from('accounts')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', acc.company_id)
        .eq('parent_code', acc.code);
      if (childCount && childCount > 0) {
        throw new Error('No se puede eliminar una cuenta que contiene subcuentas dependientes.');
      }
    }
    const { error } = await supabase.from('accounts').delete().eq('id', accountId);
    if (error) throw new Error(error.message);
    return { deleted: true, hasMovements: false };
  },

  async checkCatalogReplaceEligibility(
    companyId: string
  ): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
    if (!supabase) return { canReplace: false, hasPolizas: false, hasBankLines: false };
    return checkCatalogReplaceEligibilityInSupabase(supabase, companyId);
  },

  async replaceCompanyCatalog(
    companyId: string,
    rows: ReplaceCatalogRowInput[]
  ): Promise<{ importedCount: number; updatedCount: number }> {
    if (!supabase) throw new Error('Supabase no disponible');
    return replaceCompanyCatalogInSupabase(supabase, companyId, rows);
  }
};
