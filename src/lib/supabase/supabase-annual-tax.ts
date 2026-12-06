import { getRequiredSupabase, supabase } from '../supabase';
import {
  buildAnnualMonthlyBalancesFromMovements,
  computeAnnualFixedAssetFiscalDeduction,
  computeAnnualProvisionalPayments
} from '../../shared/engine/annual-tax-balances.helper';
import { computeDisposedAssetsBookValueOffset, resolveAnnualXmlDeductedUuids } from '../../shared/engine/annual-tax-assets.helper';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import {
  computeAnnualTaxSummary,
  resolveAnnualInpcPair
} from '../../shared/engine/annual-tax.engine';
import type { JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { computeNet113RetainedIsrCents } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type {
  AnnualTaxInputs,
  AnnualTaxSummaryResponse,
  SaveAnnualTaxInputsPayload
} from '../../shared/types/annual-tax.types';
import type { CustomInpcEntry, FixedAssetCategory, FixedAssetRecord } from '../../shared/types/fiscal.types';
import type { FiscalLossCarryforward } from '../../shared/types/ronda11.types';
import { mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { assertSupabaseFiscalLossPeriodsOpen } from './supabase-annual-tax-losses-guard';
import { assertSupabasePeriodOpen } from './supabase-polizas-locks';

function mapSnapshot(
  row: Record<string, unknown> | null,
  companyId: string,
  ejercicio: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): AnnualTaxInputs {
  const defaults = resolveAnnualInpcPair(ejercicio, undefined, undefined, customInpcEntries);
  if (!row) {
    return {
      companyId,
      ejercicio,
      inpcCierreAnterior: defaults.inpcCierreAnterior,
      inpcCierreActual: defaults.inpcCierreActual,
      cucaInicial: 0,
      aportacionesCapital: 0,
      reduccionesCapital: 0,
      cufinInicial: 0,
      dividendosPagados: 0,
      ptuPagadaAnterior: 0,
      noDeduciblesManual: 0,
      deduccionesPersonales: 0
    };
  }
  return {
    companyId: String(row.company_id ?? companyId),
    ejercicio: Number(row.ejercicio ?? ejercicio),
    inpcCierreAnterior: Number(row.inpc_cierre_anterior ?? defaults.inpcCierreAnterior),
    inpcCierreActual: Number(row.inpc_cierre_actual ?? defaults.inpcCierreActual),
    cucaInicial: Number(row.cuca_inicial ?? 0),
    aportacionesCapital: Number(row.aportaciones_capital ?? 0),
    reduccionesCapital: Number(row.reducciones_capital ?? 0),
    cufinInicial: Number(row.cufin_inicial ?? 0),
    dividendosPagados: Number(row.dividendos_pagados ?? 0),
    ptuPagadaAnterior: Number(row.ptu_pagada_anterior ?? 0),
    noDeduciblesManual: Number(row.no_deducibles_manual ?? 0),
    deduccionesPersonales: Number(row.deducciones_personales ?? 0),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

function mapAsset(row: Record<string, unknown>): FixedAssetRecord {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    codigo: String(row.codigo ?? ''),
    nombre: String(row.nombre ?? ''),
    categoria: (row.categoria as FixedAssetCategory) || 'MOBILIARIO_10',
    fechaAdquisicion: String(row.fecha_adquisicion ?? ''),
    cfdiUuid: row.cfdi_uuid ? String(row.cfdi_uuid) : null,
    montoOriginalInversion: Number(row.monto_original_inversion ?? 0),
    tasaAnualPct: Number(row.tasaAnualPct ?? row.tasa_anual_pct ?? 10),
    mesesDepreciadosPrevios: Number(row.meses_depreciados_previos ?? 0),
    inpcAdquisicion: Number(row.inpc_adquisicion ?? 138),
    inpcMedioPeriodo: Number(row.inpc_medio_periodo ?? 138),
    cuentaActivoCode: String(row.cuenta_activo_code ?? '156-01-001'),
    cuentaDepAcumCode: String(row.cuenta_dep_acum_code ?? '171-01-001'),
    cuentaGastoDepCode: String(row.cuenta_gasto_dep_code ?? '601-01-006'),
    estatus: (row.estatus as FixedAssetRecord['estatus']) || 'ACTIVO',
    fechaBaja: row.fecha_baja ? String(row.fecha_baja) : null,
    precioVenta: row.precio_venta !== null && row.precio_venta !== undefined ? Number(row.precio_venta) : null,
    bajaPolizaId: row.baja_poliza_id ? String(row.baja_poliza_id) : null,
    vehicleCapType: row.vehicle_cap_type ? String(row.vehicle_cap_type) : null,
    createdAt: String(row.created_at ?? '')
  };
}

function mapFiscalLoss(row: Record<string, unknown>): FiscalLossCarryforward {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    lossYear: Number(row.loss_year),
    originalAmount: Number(row.original_amount ?? 0),
    appliedAmount: Number(row.applied_amount ?? 0),
    remainingAmount: Number(row.remaining_amount ?? 0),
    inpcFirstUpdateMonth: row.inpc_first_update_month !== null && row.inpc_first_update_month !== undefined ? Number(row.inpc_first_update_month) : null,
    inpcLastApplied: row.inpc_last_applied !== null && row.inpc_last_applied !== undefined ? Number(row.inpc_last_applied) : null,
    notes: String(row.notes ?? ''),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

const CFDI_ANNUAL_PROJECTION =
  'id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs';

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
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapFiscalLoss);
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

    const [rawAccounts, movs, nextJanMovs, snapRes, taxRes, rawAssets, rawCfdis, rules, lossCarryforwards, thirdParties, customInpcRes] = await Promise.all([
      fetchAllRows(async (from, to) =>
        sb.from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).order('id', { ascending: true }).range(from, to)
      ),
      fetchAllRows(async (from, to) =>
        sb.from('poliza_movements')
          .select('poliza_id, account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo, origin)')
          .eq('polizas.company_id', company.id)
          .lte('polizas.ejercicio', targetYear)
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows(async (from, to) =>
        sb.from('poliza_movements')
          .select('poliza_id, account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo, origin)')
          .eq('polizas.company_id', company.id)
          .eq('polizas.ejercicio', targetYear + 1)
          .eq('polizas.periodo', 1)
          .order('id', { ascending: true })
          .range(from, to)
      ),
      sb.from('annual_tax_snapshots').select('*').eq('company_id', company.id).eq('ejercicio', targetYear).maybeSingle(),
      sb.from('tax_parameters').select('*').eq('company_id', company.id).eq('ejercicio', targetYear).order('periodo', { ascending: false }),
      fetchAllRows(async (from, to) =>
        sb.from('fixed_assets').select('*').eq('company_id', company.id).order('fecha_adquisicion', { ascending: true }).order('id', { ascending: true }).range(from, to)
      ),
      fetchAllRows(async (from, to) =>
        sb.from('cfdi_documents').select(CFDI_ANNUAL_PROJECTION).eq('company_id', company.id).order('fecha', { ascending: false }).order('id', { ascending: true }).range(from, to)
      ),
      supabaseAccountingRules.listAccountingRules(company.id),
      this.listFiscalLosses(company.id),
      supabaseFiscalAndAssets.getThirdParties(company.id),
      sb.from('custom_inpc_entries').select('year, month, inpc_value').eq('company_id', company.id)
    ]);

    const rawCfdiRows = rawCfdis as unknown as Array<Record<string, unknown>>;
    const nominaIds = rawCfdiRows
      .filter((r) => r.tipo_comprobante === 'N' && !r.xml_raw && r.id)
      .map((r) => String(r.id));
    if (nominaIds.length > 0) {
      const xmlById = new Map<string, string>();
      for (const idChunk of chunkArray(nominaIds, 100)) {
        const { data: xmlRows } = await sb.from('cfdi_documents').select('id, xml_raw').in('id', idChunk);
        for (const xr of (xmlRows || []) as Array<{ id: string; xml_raw?: string | null }>) {
          if (xr.xml_raw) xmlById.set(String(xr.id), xr.xml_raw);
        }
      }
      for (const r of rawCfdiRows) {
        const hydratedXml = xmlById.get(String(r.id));
        if (hydratedXml) r.xml_raw = hydratedXml;
      }
    }

    const customInpcEntries: Array<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>> = (
      (customInpcRes.error ? [] : customInpcRes.data) ?? []
    ).map((r: Record<string, unknown>) => ({
      year: Number(r.year),
      month: Number(r.month),
      inpcValue: Number(r.inpc_value)
    }));

    const accounts = rawAccounts.map((r) => mapSupabaseAccount(r as Record<string, unknown>));
    const joinedMovs = [...movs, ...nextJanMovs] as unknown as Array<
      JoinedPolizaMovementInput & { poliza_id?: string | null; referencia?: string | null; concepto?: string | null }
    >;
    const { trialBalance, monthlyBalancesByPeriod } = buildAnnualMonthlyBalancesFromMovements(
      accounts,
      joinedMovs,
      targetYear
    );
    const cfdis = rawCfdiRows.map((r) => mapSupabaseCfdi(r));
    const assets = rawAssets.map((a) => mapAsset(a as Record<string, unknown>));
    const isResicoPm = (company.regimenFiscal || '601').slice(0, 3) === '626' && company.rfc.trim().length !== 13;
    const xmlDeductedUuids = resolveAnnualXmlDeductedUuids(company, cfdis, targetYear);
    const fixedAssetsFiscalDeduction = computeAnnualFixedAssetFiscalDeduction(
      assets, targetYear, customInpcEntries, xmlDeductedUuids, isResicoPm
    );
    const disposedAssetsNetBookValue = computeDisposedAssetsBookValueOffset(assets, targetYear, xmlDeductedUuids);
    const inputs = mapSnapshot((snapRes.data as Record<string, unknown> | null) ?? null, company.id, targetYear, customInpcEntries);
    const taxRows = (taxRes.data ?? []) as Array<Record<string, unknown>>;
    const taxRow = taxRows[0] ?? null;
    const paymentsProvisioned = computeAnnualProvisionalPayments({
      accounts,
      movs: joinedMovs,
      ejercicio: targetYear,
      taxParameterRows: taxRows.map((r) => ({
        periodo: Number(r.periodo ?? 0),
        pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0)
      }))
    });
    const isrFavorIds = new Set(accounts.filter((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02')).map((a) => a.id));
    const bankIsrIds = new Set(accounts.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id));
    const inTargetYear = (row: (typeof joinedMovs)[number]) => {
      const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
      return Boolean(p && p.ejercicio === targetYear && p.periodo >= 1 && p.periodo <= 12);
    };
    const ytdIsrRetCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => isrFavorIds.has(r.account_id) && inTargetYear(r)));
    const ytdBankIsrCents = computeNet113RetainedIsrCents(joinedMovs.filter((r) => bankIsrIds.has(r.account_id) && inTargetYear(r)));
    const isrFavorAcc = trialBalance.find((a) => !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'));
    const init113Cents = Math.max(0, toCents(isrFavorAcc?.initialBalance ?? 0));
    const isrRetenidoAcreditable = fromCents(Math.max(ytdIsrRetCents, init113Cents > 0 ? Math.max(0, toCents(isrFavorAcc?.finalBalance ?? 0)) : 0));
    const bankFinalCents = trialBalance.filter((a) => isBankIsrRetentionAccount(a) && toCents(a.initialBalance) > 0).reduce((s, a) => s + Math.max(0, toCents(a.finalBalance)), 0);
    const bankIsrRetenidoAcreditable = fromCents(Math.max(ytdBankIsrCents, bankFinalCents));

    return computeAnnualTaxSummary({
      company,
      ejercicio: targetYear,
      trialBalance,
      monthlyBalancesByPeriod,
      fixedAssetsFiscalDeduction,
      disposedAssetsNetBookValue,
      paymentsProvisioned,
      perdidasFiscalesPendientes: Number(taxRow?.perdidas_fiscales_pendientes ?? 0),
      lossCarryforwards,
      isrRetenidoAcreditable,
      bankIsrRetenidoAcreditable,
      inputs,
      cfdis,
      rules,
      thirdParties,
      customInpcEntries
    });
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
    const withPersonal =
      payload.deduccionesPersonales !== undefined
        ? { ...baseRow, deducciones_personales: clean(payload.deduccionesPersonales) }
        : baseRow;
    let { error } = await sb.from('annual_tax_snapshots').upsert(withPersonal, { onConflict: 'company_id,ejercicio' });
    if (error && /deducciones_personales/i.test(error.message)) {
      ({ error } = await sb.from('annual_tax_snapshots').upsert(baseRow, { onConflict: 'company_id,ejercicio' }));
    }
    if (error) throw new Error(error.message);
    return this.getAnnualTaxSummary(companyId, payload.ejercicio);
  }
};
