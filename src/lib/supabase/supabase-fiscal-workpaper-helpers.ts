import { getRequiredSupabase, supabase } from '../supabase';
import { computeFiscalWorkpaperFromTrialBalance, fromCents, toCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { computeFinancialStatementsData, type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import {
  applyInpcFiscalLossesIfUnset,
  resolveDynamicTaxParametersAsync,
  type FiscalLossUpdateInput
} from '../../shared/engine/fiscal-params-carryforward.helper';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import type { AccountWithBalance, CfdiDocument, Company, FixedAssetRecord, Poliza, TaxParametersRecord, ThirdPartyRecord } from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { fetchSupabaseCustomInpcEntries } from './supabase-fiscal-assets-helpers';
import { mapSupabaseAccount } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { supabasePolizas } from './supabase-polizas';
import { fetchCompanyMovementSummary } from './supabase-reports-dashboard';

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

type TbAccLike = { id: string; code: string; name: string; satGroupCode: string; isAffectable: boolean };
type YtdRetentionMovRow = Isr113MovementLike & {
  account_id: string;
  polizas: { periodo: number } | Array<{ periodo: number }> | null;
};

export interface WorkpaperYearContext {
  company: Company;
  ejercicio: number;
  catalogAccounts: AccountWithBalance[];
  movementSummary: JoinedPolizaMovementInput[];
  cfdis: CfdiDocument[];
  yearPolizas: Poliza[];
  rules: AccountingRuleRecord[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  customInpcEntries: Awaited<ReturnType<typeof fetchSupabaseCustomInpcEntries>>;
  losses: FiscalLossUpdateInput[];
  isrFavorIds: Set<string>;
  bankRetentionIds: Set<string>;
  suaIsnIds: Set<string>;
  ytdRetentionRows: YtdRetentionMovRow[];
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

export async function fetchSupabaseFiscalLosses(companyId: string): Promise<FiscalLossUpdateInput[]> {
  if (!supabase) return [];
  try {
    const res = await supabase
      .from('fiscal_loss_carryforwards')
      .select('loss_year, remaining_amount, inpc_first_update_month, inpc_last_applied')
      .eq('company_id', companyId)
      .order('loss_year', { ascending: true });
    if (res.error || !Array.isArray(res.data)) return [];
    return (res.data as Array<Record<string, unknown>>).map((r) => ({
      lossYear: Number(r.loss_year),
      remainingAmount: Number(r.remaining_amount ?? 0),
      inpcFirstUpdateMonth: r.inpc_first_update_month !== null && r.inpc_first_update_month !== undefined ? Number(r.inpc_first_update_month) : null,
      inpcLastApplied: r.inpc_last_applied !== null && r.inpc_last_applied !== undefined ? Number(r.inpc_last_applied) : null
    }));
  } catch {
    return [];
  }
}

export async function prefetchWorkpaperYearContext(
  company: Company,
  ejercicio: number,
  maxPeriod: number
): Promise<WorkpaperYearContext> {
  const cutoff = maxPeriod === 13 ? 12 : Math.max(1, Math.min(12, maxPeriod));
  const [rawAccounts, movementSummary, cfdis, yearPolizas, rules, thirdParties, fixedAssetsRes, customInpcEntries, losses] =
    await Promise.all([
      supabase
        ? fetchAllRows(async (from, to) =>
            getRequiredSupabase().from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).range(from, to)
          )
        : Promise.resolve([] as Record<string, unknown>[]),
      supabase ? fetchCompanyMovementSummary(company.id, ejercicio) : Promise.resolve([] as JoinedPolizaMovementInput[]),
      supabaseCfdi.getCfdis(company.id, { ejercicio }),
      supabasePolizas.getPolizas(company.id, ejercicio, 'ALL'),
      supabaseAccountingRules.listAccountingRules(company.id),
      supabaseFiscalAndAssets.getThirdParties(company.id),
      supabaseFiscalAndAssets.getFixedAssets(company.id, ejercicio, cutoff),
      fetchSupabaseCustomInpcEntries(company.id),
      fetchSupabaseFiscalLosses(company.id)
    ]);

  const catalogAccounts = rawAccounts.map(mapSupabaseAccount);
  const isrFavorIds = new Set(
    catalogAccounts
      .filter((a) => a.isAffectable && !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'))
      .map((a) => a.id)
  );
  const bankRetentionIds = new Set(catalogAccounts.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id));
  const suaIsnIds = new Set(
    catalogAccounts
      .filter((a) => a.isAffectable && (a.code === '211-01-002' || a.code === '213-01-004' || a.satGroupCode === '213.04'))
      .map((a) => a.id)
  );
  const allRetentionIds = Array.from(new Set([...isrFavorIds, ...bankRetentionIds, ...suaIsnIds]));

  const ytdRetentionRows =
    supabase && allRetentionIds.length > 0 && cutoff >= 1
      ? await fetchAllRows<YtdRetentionMovRow>(async (from, to) =>
          getRequiredSupabase()
            .from('poliza_movements')
            .select('account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo)')
            .in('account_id', allRetentionIds)
            .eq('polizas.company_id', company.id)
            .eq('polizas.ejercicio', ejercicio)
            .gte('polizas.periodo', 1)
            .lte('polizas.periodo', cutoff)
            .order('id', { ascending: true })
            .range(from, to)
        )
      : [];

  return {
    company, ejercicio, catalogAccounts, movementSummary, cfdis, yearPolizas,
    rules, thirdParties, fixedAssets: fixedAssetsRes.assets, customInpcEntries, losses,
    isrFavorIds, bankRetentionIds, suaIsnIds, ytdRetentionRows
  };
}

export function computeYtdRetentionsFromContext(ctx: WorkpaperYearContext, upToPeriod: number) {
  const cutoff = upToPeriod === 13 ? 12 : Math.max(1, Math.min(12, upToPeriod));
  const isrMovs: YtdRetentionMovRow[] = [];
  const bankMovs: YtdRetentionMovRow[] = [];
  const suaMovs: YtdRetentionMovRow[] = [];
  for (const row of ctx.ytdRetentionRows) {
    const pObj = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    const per = Number(pObj?.periodo ?? 0);
    if (per < 1 || per > cutoff) continue;
    if (ctx.isrFavorIds.has(row.account_id)) isrMovs.push(row);
    if (ctx.bankRetentionIds.has(row.account_id)) bankMovs.push(row);
    if (ctx.suaIsnIds.has(row.account_id)) suaMovs.push(row);
  }
  return {
    ytdIsrRetenidoCharges: fromCents(computeNet113RetainedIsrCents(isrMovs)),
    ytdBankIsrRetenidoCharges: fromCents(computeNet113RetainedIsrCents(bankMovs)),
    ytdSuaIsnPaidCharges: fromCents(suaMovs.reduce((s, m) => s + Math.max(0, toCents(m.cargo ?? 0)), 0))
  };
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
