import { getRequiredSupabase, supabase } from '../supabase';
import {
  buildExchangeFluctuationMovements,
  buildTaxProvisionMovements,
  computeFiscalWorkpaperFromTrialBalance,
  fromCents,
  toCents
} from '../../shared/accounting-engine';
import {
  buildPersistableTaxParams,
  resolveDynamicTaxParametersAsync
} from '../../shared/engine/fiscal-params-carryforward.helper';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';
import { getDefaultDateForPeriod } from '../formatters';
import type {
  FiscalWorkpaperResponse,
  Poliza,
  TaxParametersRecord
} from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { fetchSupabaseCustomInpcEntries } from './supabase-fiscal-assets-helpers';
import { fetchAllRows } from './supabase-pagination';
import { supabasePolizas } from './supabase-polizas';

function mapSupabaseTaxParamRow(
  companyId: string,
  ejercicio: number,
  periodo: number,
  row?: Record<string, unknown> | null
): TaxParametersRecord {
  return {
    companyId,
    ejercicio,
    periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: Number(row?.perdidas_fiscales_pendientes ?? 0),
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0)
  };
}

async function fetchYtd113IsrCharges(
  companyId: string,
  ejercicio: number,
  cutoffPeriod: number,
  trialBalance: ReadonlyArray<{ id: string; code: string; satGroupCode: string; isAffectable: boolean }>
): Promise<number> {
  const isrFavorIds = trialBalance
    .filter((a) => a.isAffectable && (a.code === '113-02-001' || a.satGroupCode === '113.02'))
    .map((a) => a.id);
  if (!supabase || isrFavorIds.length === 0) return 0;
  const ytdMovs = await fetchAllRows<Isr113MovementLike>(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo)')
      .in('account_id', isrFavorIds)
      .eq('polizas.company_id', companyId)
      .eq('polizas.ejercicio', ejercicio)
      .gte('polizas.periodo', 1)
      .lte('polizas.periodo', cutoffPeriod)
      .order('id', { ascending: true })
      .range(from, to)
  );
  return fromCents(computeNet113RetainedIsrCents(ytdMovs));
}

async function resolveSupabaseTaxParams(
  companyId: string,
  ejercicio: number,
  periodo: number,
  byPeriod: ReadonlyMap<number, TaxParametersRecord>
): Promise<TaxParametersRecord> {
  const fallback0 = byPeriod.get(0) ?? mapSupabaseTaxParamRow(companyId, ejercicio, 0, null);
  if (periodo <= 1) {
    return resolveDynamicTaxParametersAsync({
      periodo,
      byPeriod,
      fallback0,
      hasActivity: false,
      computeMonthWp: () => Promise.reject(new Error('unused'))
    });
  }
  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  const companies = await supabaseCompaniesAndAccounts.getCompanies();
  const company = companies.find((c) => c.id === companyId);
  if (!company) return resolveDynamicTaxParametersAsync({ periodo, byPeriod, fallback0, hasActivity: false, computeMonthWp: () => Promise.reject(new Error('unused')) });

  const [cfdis, rules, thirdParties, fixedAssetsRes, customInpcEntries] = await Promise.all([
    supabaseCfdi.getCfdis(company.id),
    supabaseAccountingRules.listAccountingRules(company.id),
    supabaseFiscalAndAssets.getThirdParties(company.id),
    supabaseFiscalAndAssets.getFixedAssets(company.id, ejercicio, cutoff),
    fetchSupabaseCustomInpcEntries(company.id)
  ]);

  return resolveDynamicTaxParametersAsync({
    periodo,
    byPeriod,
    fallback0,
    hasActivity: true,
    computeMonthWp: async (m, monthParams) => {
      const [tb, pols] = await Promise.all([
        supabaseCompaniesAndAccounts.getAccounts(company.id, ejercicio, m),
        supabasePolizas.getPolizas(company.id, ejercicio, m)
      ]);
      const ytd = await fetchYtd113IsrCharges(company.id, ejercicio, m, tb);
      return computeFiscalWorkpaperFromTrialBalance({
        company,
        ejercicio,
        periodo: m,
        parameters: monthParams,
        trialBalance: tb,
        cfdis,
        rules,
        thirdParties,
        fixedAssets: fixedAssetsRes.assets,
        customInpcEntries,
        ytdIsrRetenidoCharges: ytd,
        periodPolizas: pols
      });
    }
  });
}

async function loadSupabaseTaxParamMap(companyId: string, ejercicio: number, periodo: number): Promise<Map<number, TaxParametersRecord>> {
  const byPeriod = new Map<number, TaxParametersRecord>();
  if (!supabase) return byPeriod;
  const { data: rows } = await supabase
    .from('tax_parameters')
    .select('*')
    .eq('company_id', companyId)
    .eq('ejercicio', ejercicio)
    .lte('periodo', Math.max(0, periodo))
    .order('periodo', { ascending: true });
  for (const r of rows ?? []) {
    const p = Number((r as { periodo?: number }).periodo ?? 0);
    byPeriod.set(p, mapSupabaseTaxParamRow(companyId, ejercicio, p, r as Record<string, unknown>));
  }
  return byPeriod;
}

export const supabaseFiscalWorkpaper = {
  async getTaxParameters(
    companyId: string,
    ejercicio: number,
    periodo = 0
  ): Promise<TaxParametersRecord> {
    if (!supabase) return mapSupabaseTaxParamRow(companyId, ejercicio, periodo, null);
    const byPeriod = await loadSupabaseTaxParamMap(companyId, ejercicio, periodo);
    return resolveSupabaseTaxParams(companyId, ejercicio, periodo, byPeriod);
  },

  async saveTaxParameters(payload: {
    companyId: string;
    ejercicio: number;
    periodo?: number;
    coeficienteUtilidad?: number;
    perdidasFiscalesPendientes?: number;
    pagosProvisionalesAnteriores?: number;
    saldoFavorIvaAnterior?: number;
    tipoCambioDofCierre?: number;
    ptuPagadaEjercicio?: number;
  }): Promise<TaxParametersRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    const targetPeriod = payload.periodo ?? 0;
    const byPeriod = await loadSupabaseTaxParamMap(payload.companyId, payload.ejercicio, targetPeriod);
    const withoutTarget = new Map(byPeriod);
    if (targetPeriod > 1) withoutTarget.delete(targetPeriod);
    const autoCarried = await resolveSupabaseTaxParams(payload.companyId, payload.ejercicio, targetPeriod, withoutTarget);
    const next = buildPersistableTaxParams({
      companyId: payload.companyId,
      ejercicio: payload.ejercicio,
      targetPeriod,
      input: payload,
      autoCarried,
      existingSaved: byPeriod.get(targetPeriod)
    });

    const { error } = await supabase.from('tax_parameters').upsert(
      {
        company_id: next.companyId,
        ejercicio: next.ejercicio,
        periodo: targetPeriod,
        coeficiente_utilidad: next.coeficienteUtilidad,
        perdidas_fiscales_pendientes: fromCents(toCents(next.perdidasFiscalesPendientes)),
        pagos_provisionales_anteriores: fromCents(toCents(next.pagosProvisionalesAnteriores)),
        saldo_favor_iva_anterior: fromCents(toCents(next.saldoFavorIvaAnterior)),
        tipo_cambio_dof_cierre: next.tipoCambioDofCierre,
        ptu_pagada_ejercicio: fromCents(toCents(next.ptuPagadaEjercicio ?? 0))
      },
      { onConflict: 'company_id,ejercicio,periodo' }
    );

    if (error) throw new Error(error.message);
    logCompanyAuditEvent({
      companyId: next.companyId,
      action: 'TAX_PARAMS_SAVE',
      entityType: 'tax_parameters',
      entityId: `${next.ejercicio}-${targetPeriod}`,
      metadata: { ejercicio: next.ejercicio, periodo: targetPeriod, coeficienteUtilidad: next.coeficienteUtilidad }
    });
    return this.getTaxParameters(payload.companyId, payload.ejercicio, targetPeriod);
  },

  async getFiscalWorkpaper(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<FiscalWorkpaperResponse> {
    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companyId ? companies.find((c) => c.id === companyId) : companies[0];
    if (!company) throw new Error(`Empresa no encontrada: ${companyId || 'sin ID'}`);

    const ejercicio = year || company.currentYear || 2026;
    const periodo = period || company.currentPeriod || 10;

    const [parameters, trialBalance, cfdis, thirdParties, rules, periodPolizas, fixedAssetsRes, customInpcEntries] = await Promise.all([
      this.getTaxParameters(company.id, ejercicio, periodo),
      supabaseCompaniesAndAccounts.getAccounts(company.id, ejercicio, periodo),
      supabaseCfdi.getCfdis(company.id),
      supabaseFiscalAndAssets.getThirdParties(company.id),
      supabaseAccountingRules.listAccountingRules(company.id),
      supabasePolizas.getPolizas(company.id, ejercicio, periodo),
      supabaseFiscalAndAssets.getFixedAssets(company.id, ejercicio, periodo),
      fetchSupabaseCustomInpcEntries(company.id)
    ]);

    const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
    const ytdIsrRetenidoCharges = await fetchYtd113IsrCharges(
      company.id,
      ejercicio,
      cutoffPeriod,
      trialBalance
    );

    return computeFiscalWorkpaperFromTrialBalance({
      company,
      ejercicio,
      periodo,
      parameters,
      trialBalance,
      cfdis,
      rules,
      thirdParties,
      fixedAssets: fixedAssetsRes.assets,
      customInpcEntries,
      ytdIsrRetenidoCharges,
      periodPolizas
    });
  },

  async generateTaxProvisionPoliza(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<Poliza> {
    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companyId ? companies.find((c) => c.id === companyId) : companies[0];
    if (!company) throw new Error(`Empresa no encontrada: ${companyId || 'sin ID'}`);
    const ejercicio = year || company.currentYear || 2026;
    const periodo = period || company.currentPeriod || 10;

    const existingPolizas = await supabasePolizas.getPolizas(companyId, ejercicio, periodo);
    const hasExistingTaxProvision = existingPolizas.some((p) => isTaxProvisionPoliza(p, periodo));
    if (hasExistingTaxProvision) {
      throw new Error(
        `Ya existe una póliza de provisión de impuestos ISR/IVA para ${ejercicio}-${String(periodo).padStart(2, '0')}. Elimínala antes de regenerar.`
      );
    }

    const wp = await this.getFiscalWorkpaper(companyId, ejercicio, periodo);
    const accounts = await supabaseCompaniesAndAccounts.getAccounts(companyId, ejercicio, periodo);
    const movements = buildTaxProvisionMovements(wp, accounts, periodo, ejercicio, {
      roundArt20Cff: true
    });
    const fecha = getDefaultDateForPeriod(ejercicio, periodo);

    return supabasePolizas.createPoliza({
      companyId,
      tipo: 'DIARIO',
      fecha,
      ejercicio,
      periodo,
      concepto: `Póliza de Provisión de Impuestos Federales ISR e IVA (${periodo}/${ejercicio})`,
      cfdiUuid: null,
      movements
    });
  },

  async generateExchangePoliza(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<Poliza> {
    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companyId ? companies.find((c) => c.id === companyId) : companies[0];
    if (!company) throw new Error(`Empresa no encontrada: ${companyId || 'sin ID'}`);
    const ejercicio = year || company.currentYear || 2026;
    const periodo = period || company.currentPeriod || 10;

    const existingPolizas = await supabasePolizas.getPolizas(companyId, ejercicio, periodo);
    const hasExchangePoliza = existingPolizas.some((p) => {
      const lower = p.concepto.toLowerCase();
      return (
        lower.includes('fluctuación cambiaria') ||
        lower.includes('fluctuacion cambiaria') ||
        p.movements.some((m) => m.referencia.startsWith('TC-DOF-'))
      );
    });
    if (hasExchangePoliza) {
      throw new Error(
        `Ya existe una póliza de fluctuación cambiaria USD registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}. Elimínala antes de regenerar.`
      );
    }

    const wp = await this.getFiscalWorkpaper(companyId, ejercicio, periodo);
    const accounts = await supabaseCompaniesAndAccounts.getAccounts(companyId, ejercicio, periodo);
    const plan = buildExchangeFluctuationMovements(wp, accounts);
    const fecha = getDefaultDateForPeriod(ejercicio, periodo);

    return supabasePolizas.createPoliza({
      companyId,
      tipo: 'DIARIO',
      fecha,
      ejercicio,
      periodo,
      concepto: plan.concept,
      cfdiUuid: null,
      movements: plan.movements
    });
  }
};
