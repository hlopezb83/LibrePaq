import { isCiMockRpcFallbackError, supabase } from '../supabase';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { Company } from '../../shared/types';
import { deleteCompanyFallbackInSupabase } from './supabase-accounts-helpers';
import { checkCatalogReplaceEligibilityInSupabase, replaceCompanyCatalogInSupabase, type ReplaceCatalogRowInput } from './supabase-catalog-replace';
import { mapSupabaseCompany } from './supabase-mappers';
import { createCompanyWithSeedInSupabase, type CreateCompanyPayloadInput } from './supabase-company-seeder';

export const catalogOperations = {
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

export const companies = {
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
};
