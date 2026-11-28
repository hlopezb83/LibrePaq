import { getRequiredSupabase, supabase } from '../supabase';
import { computeFiscalWorkpaperFromTrialBalance, fromCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount } from '../../shared/engine/annual-tax-inflation.helper';
import { resolveDynamicTaxParametersAsync } from '../../shared/engine/fiscal-params-carryforward.helper';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import type { TaxParametersRecord } from '../../shared/types';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { fetchSupabaseCustomInpcEntries } from './supabase-fiscal-assets-helpers';
import { fetchAllRows } from './supabase-pagination';
import { supabasePolizas } from './supabase-polizas';

export function mapSupabaseTaxParamRow(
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
    ptuPagadaEjercicio: Number(row?.ptu_pagada_ejercicio ?? 0),
    overridePagosAnteriores: Boolean(row?.override_pagos_anteriores),
    overrideSaldoFavorIva: Boolean(row?.override_saldo_favor_iva)
  };
}

export async function fetchYtd113IsrCharges(
  companyId: string,
  ejercicio: number,
  cutoffPeriod: number,
  trialBalance: ReadonlyArray<{ id: string; code: string; name: string; satGroupCode: string; isAffectable: boolean }>
): Promise<number> {
  const isrFavorIds = trialBalance
    .filter((a) => a.isAffectable && !isBankIsrRetentionAccount(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'))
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

  const [cfdis, rules, thirdParties, fixedAssetsRes, customInpcEntries] = await Promise.all([
    supabaseCfdi.getCfdis(company.id),
    supabaseAccountingRules.listAccountingRules(company.id),
    supabaseFiscalAndAssets.getThirdParties(company.id),
    supabaseFiscalAndAssets.getFixedAssets(company.id, ejercicio, cutoff),
    fetchSupabaseCustomInpcEntries(company.id)
  ]);

  return resolveDynamicTaxParametersAsync({
    periodo, byPeriod, fallback0, hasActivity: true,
    computeMonthWp: async (m, monthParams) => {
      const [tb, pols] = await Promise.all([
        supabaseCompaniesAndAccounts.getAccounts(company.id, ejercicio, m),
        supabasePolizas.getPolizas(company.id, ejercicio, m)
      ]);
      const ytd = await fetchYtd113IsrCharges(company.id, ejercicio, m, tb);
      return computeFiscalWorkpaperFromTrialBalance({
        company, ejercicio, periodo: m, parameters: monthParams, trialBalance: tb,
        cfdis, rules, thirdParties, fixedAssets: fixedAssetsRes.assets,
        customInpcEntries, ytdIsrRetenidoCharges: ytd, periodPolizas: pols
      });
    }
  });
}

export async function loadSupabaseTaxParamMap(
  companyId: string,
  ejercicio: number,
  periodo: number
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
