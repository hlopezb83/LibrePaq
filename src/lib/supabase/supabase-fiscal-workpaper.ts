import type { DashboardLoad } from './supabase-workpaper-year';
import { supabase } from '../supabase';
import { buildExchangeFluctuationMovements, buildTaxProvisionMovements, computeFiscalWorkpaperFromTrialBalance, fromCents, toCents } from '../../shared/accounting-engine';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import { applyInpcFiscalLossesIfUnset } from '../../shared/engine/fiscal-params-carryforward.helper';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';
import { getDefaultDateForPeriod } from '../formatters';
import type { FiscalWorkpaperResponse, Poliza } from '../../shared/types';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { getRequiredSupabase } from '../supabase';
import { computeYtdRetentionsFromContext, loadSupabaseTaxParamMap, prefetchWorkpaperYearContext, resolveSupabaseTaxParamsWithContext } from './supabase-fiscal-workpaper-helpers';
import { supabasePolizas } from './supabase-polizas';
import { taxPeriods } from './supabase-fiscal-parameters';

export const supabaseFiscalWorkpaper = {
  ...taxPeriods,

  async getFiscalWorkpaper(
    companyId: string,
    year?: number,
    period?: number,
    shared?: DashboardLoad
  ): Promise<FiscalWorkpaperResponse> {
    const companies = shared?.report?.company.id === companyId
      ? [shared.report.company] : await supabaseCompaniesAndAccounts.getCompanies();
    const company = companyId ? companies.find((c) => c.id === companyId) : companies[0];
    if (!company) throw new Error(`Empresa no encontrada: ${companyId || 'sin ID'}`);

    const ejercicio = year || company.currentYear || 2026;
    const periodo = period || company.currentPeriod || 10;
    const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));

    const [byPeriod, ctx] = await Promise.all([
      loadSupabaseTaxParamMap(company.id, ejercicio, periodo),
      prefetchWorkpaperYearContext(company, ejercicio, cutoffPeriod, shared)
    ]);

    const rawParameters = await resolveSupabaseTaxParamsWithContext(
      company.id, ejercicio, periodo, byPeriod, ctx
    );
    const parameters = applyInpcFiscalLossesIfUnset(
      rawParameters, ctx.losses, ejercicio, periodo, ctx.customInpcEntries
    );
    const trialBalance = computeFinancialStatementsData(
      ctx.company, ctx.catalogAccounts, ctx.movementSummary, ejercicio, periodo
    ).trialBalance;
    const periodPolizas = ctx.yearPolizas.filter((p) => p.periodo === periodo);
    const ytd = computeYtdRetentionsFromContext(ctx, cutoffPeriod);

    return computeFiscalWorkpaperFromTrialBalance({
      company: ctx.company,
      ejercicio,
      periodo,
      parameters,
      trialBalance,
      cfdis: ctx.cfdis,
      rules: ctx.rules,
      thirdParties: ctx.thirdParties,
      fixedAssets: ctx.fixedAssets,
      customInpcEntries: ctx.customInpcEntries,
      ytdIsrRetenidoCharges: ytd.ytdIsrRetenidoCharges,
      ytdBankIsrRetenidoCharges: ytd.ytdBankIsrRetenidoCharges,
      ytdSuaIsnPaidCharges: ytd.ytdSuaIsnPaidCharges,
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
      systemJobKey: `TAX_PROVISION:${ejercicio}-${String(periodo).padStart(2, '0')}`,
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
    const usdAccById = new Map(
      accounts.filter((a) => a.isAffectable && a.currency === 'USD').map((a) => [a.id, a])
    );
    const meBalancesByAccountId = new Map<string, number>();
    if (usdAccById.size > 0 && supabase) {
      type MeMovRow = {
        account_id: string;
        cargo_me: number | null;
        abono_me: number | null;
        polizas: { ejercicio: number; periodo: number } | Array<{ ejercicio: number; periodo: number }>;
      };
      const rows = await fetchAllRows<MeMovRow>(async (from, to) =>
        getRequiredSupabase()
          .from('poliza_movements')
          .select('account_id, cargo_me, abono_me, polizas!inner(company_id, ejercicio, periodo)')
          .in('account_id', Array.from(usdAccById.keys()))
          .eq('polizas.company_id', companyId)
          .lte('polizas.ejercicio', ejercicio)
          .order('id', { ascending: true })
          .range(from, to)
      );
      const sumsByAcc = new Map<string, { cargoCents: number; abonoCents: number }>();
      for (const r of rows) {
        if (r.cargo_me == null && r.abono_me == null) continue;
        const pol = Array.isArray(r.polizas) ? r.polizas[0] : r.polizas;
        if (!pol) continue;
        if (pol.ejercicio > ejercicio || (pol.ejercicio === ejercicio && pol.periodo > periodo)) continue;
        const prev = sumsByAcc.get(r.account_id) ?? { cargoCents: 0, abonoCents: 0 };
        prev.cargoCents += toCents(Number(r.cargo_me ?? 0));
        prev.abonoCents += toCents(Number(r.abono_me ?? 0));
        sumsByAcc.set(r.account_id, prev);
      }
      for (const [accountId, sums] of sumsByAcc.entries()) {
        const acc = usdAccById.get(accountId);
        if (!acc) continue;
        const netCents = acc.nature === 'ACREEDORA' ? sums.abonoCents - sums.cargoCents : sums.cargoCents - sums.abonoCents;
        meBalancesByAccountId.set(accountId, fromCents(netCents));
      }
    }
    const plan = buildExchangeFluctuationMovements(wp, accounts, { meBalancesByAccountId });
    const fecha = getDefaultDateForPeriod(ejercicio, periodo);

    return supabasePolizas.createPoliza({
      companyId,
      tipo: 'DIARIO',
      fecha,
      ejercicio,
      periodo,
      concepto: plan.concept,
      cfdiUuid: null,
      systemJobKey: `EXCHANGE_FLUCTUATION:${ejercicio}-${String(periodo).padStart(2, '0')}`,
      movements: plan.movements
    });
  }
};
