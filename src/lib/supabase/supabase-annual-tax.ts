import { readRows, readDbAmount, readRowId } from './validated-rows';
import { getRequiredSupabase, supabase } from '../supabase';
import { resolveAnnualInpcPair } from '../../shared/engine/annual-tax.engine';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AnnualTaxSummaryResponse, SaveAnnualTaxInputsPayload } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { mapSupabaseCompany } from './supabase-mappers';
import { assertSupabaseFiscalLossPeriodsOpen } from './supabase-annual-tax-losses-guard';
import { assertSupabasePeriodOpen } from './supabase-polizas-locks';
import { mapAnnualFiscalLossRow, normalizeSueldos605Inputs, prepareAnnualProvisionalOverride } from './supabase-annual-tax-helpers';
import { loadAnnualInputs } from './supabase-annual-inputs';
import { summarizeAnnualInputs } from './supabase-annual-summary';

export const supabaseAnnualTax = {
  async listFiscalLosses(companyId: string): Promise<FiscalLossCarryforward[]> {
    if (!supabase) return [];
    const { data, error } = await getRequiredSupabase()
      .from('fiscal_loss_carryforwards')
      .select('*')
      .eq('company_id', companyId)
      .order('loss_year', { ascending: true });
    if (error) {
      if (/fiscal_loss_carryforwards/i.test(error.message)) return [];
      throw new Error(error.message);
    }
    const years = new Set<number>();
    const losses = readRows(data ?? [], companyId).map(row => {
      const year = row.loss_year;
      if (typeof year !== 'number' || !Number.isInteger(year) || years.has(year)) {
        throw Error('Ejercicio de pérdida fiscal inválido o duplicado.');
      }
      years.add(year);
      return mapAnnualFiscalLossRow({
        ...row, id: readRowId(row.id), company_id: readRowId(row.company_id),
        original_amount: readDbAmount(row.original_amount), applied_amount: readDbAmount(row.applied_amount),
        remaining_amount: readDbAmount(row.remaining_amount),
      });
    });
    return losses;
  },

  async upsertFiscalLoss(
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & { id?: string; ejercicio?: number }
  ): Promise<FiscalLossCarryforward[]> {
    if (!supabase) throw new Error('Supabase no disponible');
    await assertSupabaseFiscalLossPeriodsOpen(companyId, payload.ejercicio);
    const sb = getRequiredSupabase();
    const originalCents = toCents(payload.originalAmount);
    const appliedCents = toCents(payload.appliedAmount);
    assertAccountingInvariant(originalCents >= 0 && appliedCents >= 0, 'INVALID_FISCAL_LOSS_AMOUNT', 'Los montos de pérdida fiscal no pueden ser negativos.');
    const original = fromCents(originalCents);
    const applied = fromCents(appliedCents);
    const remainingCents = payload.remainingAmount !== undefined ? toCents(payload.remainingAmount) : Math.max(0, originalCents - appliedCents);
    assertAccountingInvariant(
      remainingCents >= 0 && remainingCents <= originalCents,
      'INVALID_FISCAL_LOSS_REMAINING',
      'El remanente por amortizar debe estar entre 0 y el monto original de la pérdida.'
    );
    const remaining = fromCents(remainingCents);
    const row = {
      id: payload.id || `flc_${companyId}_${payload.lossYear}`,
      company_id: companyId,
      loss_year: Math.round(payload.lossYear),
      original_amount: original,
      applied_amount: applied,
      remaining_amount: remaining,
      inpc_first_update_month: payload.inpcFirstUpdateMonth ?? null,
      inpc_last_applied: payload.inpcLastApplied ?? null,
      notes: payload.notes ?? '',
      updated_at: new Date().toISOString()
    };
    const { error } = await sb.from('fiscal_loss_carryforwards').upsert(row, { onConflict: 'company_id,loss_year' });
    if (error) throw new Error(error.message);
    return this.listFiscalLosses(companyId);
  },

  async deleteFiscalLoss(companyId: string, lossId: string, ejercicio?: number): Promise<FiscalLossCarryforward[]> {
    if (!supabase) throw new Error('Supabase no disponible');
    await assertSupabaseFiscalLossPeriodsOpen(companyId, ejercicio);
    const { error } = await getRequiredSupabase()
      .from('fiscal_loss_carryforwards')
      .delete()
      .eq('company_id', companyId)
      .eq('id', lossId);
    if (error) throw new Error(error.message);
    return this.listFiscalLosses(companyId);
  },

  async getAnnualTaxSummary(companyId: string, ejercicio?: number): Promise<AnnualTaxSummaryResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    const sb = getRequiredSupabase();
    const { data: cRow } = await sb.from('companies').select('*').eq('id', companyId).maybeSingle();
    if (!cRow) throw new Error(`Empresa no encontrada: ${companyId}`);
    const company = mapSupabaseCompany(cRow as Record<string, unknown>);
    const targetYear = ejercicio && ejercicio > 2000 ? ejercicio : company.currentYear;

    const annual = await loadAnnualInputs(sb, company, targetYear, id => this.listFiscalLosses(id));
    return summarizeAnnualInputs(company, targetYear, annual);
  },

  async saveAnnualTaxInputs(companyId: string, payload: SaveAnnualTaxInputsPayload): Promise<AnnualTaxSummaryResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    await assertSupabasePeriodOpen(companyId, payload.ejercicio, 12);
    await assertSupabasePeriodOpen(companyId, payload.ejercicio, 13);
    const sb = getRequiredSupabase();
    const clean = (v: number) => fromCents(Math.max(0, toCents(v)));
    const id = `ats_${companyId}_${payload.ejercicio}`;
    const defaults = resolveAnnualInpcPair(payload.ejercicio);
    const baseRow = {
      id,
      company_id: companyId,
      ejercicio: payload.ejercicio,
      inpc_cierre_anterior: Number(payload.inpcCierreAnterior) > 0 ? Number(payload.inpcCierreAnterior) : defaults.inpcCierreAnterior,
      inpc_cierre_actual: Number(payload.inpcCierreActual) > 0 ? Number(payload.inpcCierreActual) : defaults.inpcCierreActual,
      cuca_inicial: clean(payload.cucaInicial),
      aportaciones_capital: clean(payload.aportacionesCapital),
      reducciones_capital: clean(payload.reduccionesCapital),
      cufin_inicial: clean(payload.cufinInicial),
      dividendos_pagados: clean(payload.dividendosPagados),
      ptu_pagada_anterior: clean(payload.ptuPagadaAnterior),
      no_deducibles_manual: clean(payload.noDeduciblesManual),
      updated_at: new Date().toISOString()
    };
    const withPersonal: Record<string, unknown> =
      payload.deduccionesPersonales !== undefined
        ? { ...baseRow, deducciones_personales: clean(payload.deduccionesPersonales) }
        : { ...baseRow };
    if (payload.sueldos605Inputs !== undefined) {
      withPersonal.sueldos_605_inputs = payload.sueldos605Inputs
        ? (normalizeSueldos605Inputs(payload.sueldos605Inputs) ?? null)
        : null;
    }
    const payment = payload.pagosProvisionalesEfectuados === undefined ? null :
      await prepareAnnualProvisionalOverride(sb, companyId, payload.ejercicio, payload.pagosProvisionalesEfectuados);
    let { error } = await sb.from('annual_tax_snapshots').upsert(withPersonal, { onConflict: 'company_id,ejercicio' });
    if (error && /sueldos_605_inputs/i.test(error.message)) {
      const { sueldos_605_inputs: _omit, ...without605 } = withPersonal;
      ({ error } = await sb.from('annual_tax_snapshots').upsert(without605, { onConflict: 'company_id,ejercicio' }));
    }
    if (error && /deducciones_personales/i.test(error.message)) {
      ({ error } = await sb.from('annual_tax_snapshots').upsert(baseRow, { onConflict: 'company_id,ejercicio' }));
    }
    if (error) throw new Error(error.message);

    if (payment) {
      const { error: paymentError } = await sb.from('tax_parameters').upsert(payment, {
        onConflict: 'company_id,ejercicio,periodo'
      });
      if (paymentError) throw new Error(paymentError.message);
    }

    return this.getAnnualTaxSummary(companyId, payload.ejercicio);
  }
};
