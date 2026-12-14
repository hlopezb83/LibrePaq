import { getRequiredSupabase, supabase } from '../supabase';
import { computeFiscalWorkpaperFromTrialBalance, fromCents, toCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import { applyInpcFiscalLossesIfUnset, resolveDynamicTaxParametersAsync } from '../../shared/engine/fiscal-params-carryforward.helper';
import { computeNet113RetainedIsrCents, type Isr113MovementLike } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import type { TaxParametersRecord } from '../../shared/types';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { type TbAccLike, type WorkpaperYearContext, prefetchWorkpaperYearContext, computeYtdRetentionsFromContext } from './supabase-workpaper-year';
export { type WorkpaperYearContext, fetchSupabaseFiscalLosses, prefetchWorkpaperYearContext, computeYtdRetentionsFromContext } from './supabase-workpaper-year';

export function mapSupabaseTaxParamRow(
  companyId: string,
  ejercicio: number,
  periodo: number,
  row?: Record<string, unknown> | null
): TaxParametersRecord {
  return {
    companyId, ejercicio, periodo,
    coeficienteUtilidad: Number(row?.coeficiente_utilidad ?? 0),
    perdidasFiscalesPendientes: Number(row?.perdidas_fiscales_pendientes ?? 0),
    pagosProvisionalesAnteriores: Number(row?.pagos_provisionales_anteriores ?? 0),
    saldoFavorIvaAnterior: Number(row?.saldo_favor_iva_anterior ?? 0),
    tipoCambioDofCierre: Number(row?.tipo_cambio_dof_cierre ?? 0),
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0),
    overridePagosAnteriores: Boolean(row?.override_pagos_anteriores),
    overrideSaldoFavorIva: Boolean(row?.override_saldo_favor_iva),
    overridePerdidasFiscales: Boolean(row?.override_perdidas_fiscales),
    ivaRetenidoEnteradoMesAnterior: Number(row?.iva_retenido_enterado_mes_anterior ?? 0),
    overrideIvaRetenidoEnterado: Boolean(row?.override_iva_retenido_enterado)
  };
}

async function fetchYtdMovsForAccountIds(
  companyId: string, ejercicio: number, cutoffPeriod: number, accountIds: readonly string[]
): Promise<Isr113MovementLike[]> {
  if (!supabase || accountIds.length === 0) return [];
  return fetchAllRows<Isr113MovementLike>(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo)')
      .in('account_id', accountIds as string[])
      .eq('polizas.company_id', companyId)
      .eq('polizas.ejercicio', ejercicio)
      .gte('polizas.periodo', 1)
      .lte('polizas.periodo', cutoffPeriod)
      .order('id', { ascending: true })
      .range(from, to)
  );
}

export async function fetchYtd113IsrCharges(
  companyId: string, ejercicio: number, cutoffPeriod: number, trialBalance: ReadonlyArray<TbAccLike>
): Promise<number> {
  const isrFavorIds = trialBalance
    .filter((a) => a.isAffectable && !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'))
    .map((a) => a.id);
  const ytdMovs = await fetchYtdMovsForAccountIds(companyId, ejercicio, cutoffPeriod, isrFavorIds);
  return fromCents(computeNet113RetainedIsrCents(ytdMovs));
}

export async function fetchYtdBank113IsrCharges(
  companyId: string, ejercicio: number, cutoffPeriod: number, trialBalance: ReadonlyArray<TbAccLike>
): Promise<number> {
  const bankIds = trialBalance.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id);
  const ytdMovs = await fetchYtdMovsForAccountIds(companyId, ejercicio, cutoffPeriod, bankIds);
  return fromCents(computeNet113RetainedIsrCents(ytdMovs));
}

export async function fetchYtdSuaIsnPaidCharges(
  companyId: string, ejercicio: number, cutoffPeriod: number, trialBalance: ReadonlyArray<TbAccLike>
): Promise<number> {
  const suaIsnIds = trialBalance
    .filter((a) => a.isAffectable && (a.code === '211-01-002' || a.code === '213-01-004' || a.satGroupCode === '213.04'))
    .map((a) => a.id);
  const ytdMovs = await fetchYtdMovsForAccountIds(companyId, ejercicio, cutoffPeriod, suaIsnIds);
  const cents = ytdMovs.reduce((s, m) => s + Math.max(0, toCents(m.cargo ?? 0)), 0);
  return fromCents(cents);
}

export async function resolveSupabaseTaxParamsWithContext(
  companyId: string,
  ejercicio: number,
  periodo: number,
  byPeriod: ReadonlyMap<number, TaxParametersRecord>,
  ctx?: WorkpaperYearContext
): Promise<TaxParametersRecord> {
  const fallback0 = byPeriod.get(0) ?? mapSupabaseTaxParamRow(companyId, ejercicio, 0, null);
  if (periodo <= 1 || !ctx) {
    return resolveDynamicTaxParametersAsync({
      periodo, byPeriod, fallback0, hasActivity: false,
      computeMonthWp: () => Promise.reject(new Error('unused'))
    });
  }

  return resolveDynamicTaxParametersAsync({
    periodo, byPeriod, fallback0, hasActivity: true,
    computeMonthWp: async (m, monthParams) => {
      const tb = computeFinancialStatementsData(
        ctx.company, ctx.catalogAccounts, ctx.movementSummary, ejercicio, m
      ).trialBalance;
      const pols = ctx.yearPolizas.filter((p) => p.periodo === m);
      const ytd = computeYtdRetentionsFromContext(ctx, m);
      return computeFiscalWorkpaperFromTrialBalance({
        company: ctx.company, ejercicio, periodo: m,
        parameters: applyInpcFiscalLossesIfUnset(monthParams, ctx.losses, ejercicio, m, ctx.customInpcEntries),
        trialBalance: tb, cfdis: ctx.cfdis, rules: ctx.rules, thirdParties: ctx.thirdParties,
        fixedAssets: ctx.fixedAssets, customInpcEntries: ctx.customInpcEntries,
        ytdIsrRetenidoCharges: ytd.ytdIsrRetenidoCharges,
        ytdBankIsrRetenidoCharges: ytd.ytdBankIsrRetenidoCharges,
        ytdSuaIsnPaidCharges: ytd.ytdSuaIsnPaidCharges,
        periodPolizas: pols
      });
    }
  });
}

export async function resolveSupabaseTaxParams(
  companyId: string,
  ejercicio: number,
  periodo: number,
  byPeriod: ReadonlyMap<number, TaxParametersRecord>
): Promise<TaxParametersRecord> {
  const fallback0 = byPeriod.get(0) ?? mapSupabaseTaxParamRow(companyId, ejercicio, 0, null);
  if (periodo <= 1) {
    return resolveDynamicTaxParametersAsync({
      periodo, byPeriod, fallback0, hasActivity: false,
      computeMonthWp: () => Promise.reject(new Error('unused'))
    });
  }
  const cutoff = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo - 1));
  const companies = await supabaseCompaniesAndAccounts.getCompanies();
  const company = companies.find((c) => c.id === companyId);
  if (!company) {
    return resolveDynamicTaxParametersAsync({
      periodo, byPeriod, fallback0, hasActivity: false,
      computeMonthWp: () => Promise.reject(new Error('unused'))
    });
  }
  const ctx = await prefetchWorkpaperYearContext(company, ejercicio, cutoff);
  return resolveSupabaseTaxParamsWithContext(companyId, ejercicio, periodo, byPeriod, ctx);
}

export async function loadSupabaseTaxParamMap(
  companyId: string, ejercicio: number, periodo: number
): Promise<Map<number, TaxParametersRecord>> {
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
