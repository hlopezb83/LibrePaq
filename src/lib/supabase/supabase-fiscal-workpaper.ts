import { supabase } from '../supabase';
import {
  buildExchangeFluctuationMovements,
  buildTaxProvisionMovements,
  computeFiscalWorkpaperFromTrialBalance,
  fromCents,
  toCents
} from '../../shared/accounting-engine';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import { applyInpcFiscalLossesIfUnset, buildPersistableTaxParams } from '../../shared/engine/fiscal-params-carryforward.helper';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';
import { getDefaultDateForPeriod } from '../formatters';
import type { FiscalWorkpaperResponse, Poliza, TaxParametersRecord } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { getRequiredSupabase } from '../supabase';
import {
  computeYtdRetentionsFromContext,
  loadSupabaseTaxParamMap,
  mapSupabaseTaxParamRow,
  prefetchWorkpaperYearContext,
  resolveSupabaseTaxParams,
  resolveSupabaseTaxParamsWithContext
} from './supabase-fiscal-workpaper-helpers';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';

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
    overridePagosAnteriores?: boolean;
    overrideSaldoFavorIva?: boolean;
    overridePerdidasFiscales?: boolean;
    ivaRetenidoEnteradoMesAnterior?: number;
    overrideIvaRetenidoEnterado?: boolean;
  }): Promise<TaxParametersRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    const targetPeriod = payload.periodo ?? 0;
    if (targetPeriod > 0) {
      await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, targetPeriod);
    } else {
      for (let p = 1; p <= 13; p += 1) await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, p);
    }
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

    const baseRow = {
      company_id: next.companyId,
      ejercicio: next.ejercicio,
      periodo: targetPeriod,
      coeficiente_utilidad: next.coeficienteUtilidad,
      perdidas_fiscales_pendientes: fromCents(toCents(next.perdidasFiscalesPendientes)),
      pagos_provisionales_anteriores: fromCents(toCents(next.pagosProvisionalesAnteriores)),
      saldo_favor_iva_anterior: fromCents(toCents(next.saldoFavorIvaAnterior)),
      tipo_cambio_dof_cierre: next.tipoCambioDofCierre,
      ptu_pagada_ejercicio: fromCents(toCents(next.ptuPagadaEjercicio ?? 0)),
      override_pagos_anteriores: Boolean(next.overridePagosAnteriores),
      override_saldo_favor_iva: Boolean(next.overrideSaldoFavorIva)
    };
    const ivaRetRow = {
      ...baseRow,
      iva_retenido_enterado_mes_anterior: fromCents(toCents(next.ivaRetenidoEnteradoMesAnterior ?? 0)),
      override_iva_retenido_enterado: Boolean(next.overrideIvaRetenidoEnterado)
    };
    const fullRow = {
      ...ivaRetRow,
      override_perdidas_fiscales: Boolean(next.overridePerdidasFiscales)
    };
    let { error } = await supabase.from('tax_parameters').upsert(fullRow, { onConflict: 'company_id,ejercicio,periodo' });
    if (error && /override_perdidas_fiscales/i.test(error.message)) {
      ({ error } = await supabase.from('tax_parameters').upsert(ivaRetRow, { onConflict: 'company_id,ejercicio,periodo' }));
    }
    if (error && /iva_retenido_enterado|override_iva_retenido_enterado/i.test(error.message)) {
      ({ error } = await supabase.from('tax_parameters').upsert(baseRow, { onConflict: 'company_id,ejercicio,periodo' }));
    }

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
    const cutoffPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));

    const [byPeriod, ctx] = await Promise.all([
      loadSupabaseTaxParamMap(company.id, ejercicio, periodo),
      prefetchWorkpaperYearContext(company, ejercicio, cutoffPeriod)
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
