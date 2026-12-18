import { assertAssetDates } from '../../shared/asset-dates';
import { supabase } from '../supabase';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { buildDepreciationPolizaPlan, toCents } from '../../shared/accounting-engine';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import { getDefaultDateForPeriod } from '../formatters';
import { parseCalendarDate } from '../../shared/date-utils';
import { applySupabaseAssetPostDepreciationUpdates, executeSupabaseFixedAssetBaja, executeSupabaseFixedAssetUpdate, fetchSupabaseDepreciationHistoryMap, revertSupabaseDepreciationForPoliza, type UpdateFixedAssetPayload } from './supabase-fiscal-assets-dep';
import { tryDepreciationPolizaAtomicRpc } from './supabase-fiscal-assets-rpc';
import type { FixedAssetCategory, FixedAssetRecord, FixedAssetsResponse, Poliza, VehicleCapType } from '../../shared/types';
import type { BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import { fetchSupabaseCustomInpcEntries, saveThirdPartyWithClient } from './supabase-fiscal-assets-helpers';
import { periodLocks, assetQueries } from './supabase-asset-queries';
import { assetRemoval } from './supabase-asset-removal';

export { saveThirdPartyWithClient };

export type { UpdateFixedAssetPayload };

export const supabaseFiscalAndAssets = {
  ...assetQueries,

  async createFixedAsset(payload: {
    companyId: string;
    codigo: string;
    nombre: string;
    categoria: FixedAssetCategory;
    fechaAdquisicion: string;
    cfdiUuid?: string | null;
    montoOriginalInversion: number;
    tasaAnualPct: number;
    mesesDepreciadosPrevios?: number;
    inpcAdquisicion?: number;
    inpcMedioPeriodo?: number;
    cuentaActivoCode?: string;
    cuentaDepAcumCode?: string;
    cuentaGastoDepCode?: string;
    vehicleCapType?: VehicleCapType | null;
  }): Promise<FixedAssetsResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data: comp } = await supabase
      .from('companies')
      .select('current_year, current_period')
      .eq('id', payload.companyId)
      .maybeSingle();
    const activeYear = Number(comp?.current_year) || 2026;
    const activePeriod = Number(comp?.current_period) || 10;
    await assertSupabasePeriodOpen(payload.companyId, activeYear, activePeriod);
    assertAssetDates(payload.fechaAdquisicion);
    const priorMonths = Math.max(0, Math.floor(payload.mesesDepreciadosPrevios || 0));
    if (priorMonths === 0) {
      const acq = parseCalendarDate(payload.fechaAdquisicion, activeYear, activePeriod);
      await assertSupabasePeriodOpen(payload.companyId, acq.year, acq.month);
    }
    const moiCents = Math.max(0, toCents(payload.montoOriginalInversion));
    const annualRate = Math.max(0, Math.min(100, payload.tasaAnualPct)) / 100;
    const priorAccumCents = priorMonths > 0 ? Math.round((moiCents * annualRate * priorMonths) / 12) : 0;
    const estatus: FixedAssetRecord['estatus'] =
      moiCents > 0 && priorAccumCents >= moiCents ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';

    const inpcAdq = payload.inpcAdquisicion ?? 132.54;
    const inpcMedio = payload.inpcMedioPeriodo ?? 136.82;
    if (!Number.isFinite(inpcAdq) || inpcAdq <= 0 || !Number.isFinite(inpcMedio) || inpcMedio <= 0) {
      throw new Error('El INPC de adquisición y el INPC medio del periodo deben ser mayores a cero.');
    }
    const id = `fa_${crypto.randomUUID().slice(0, 8)}`;
    const { error } = await supabase.from('fixed_assets').insert({
      id,
      company_id: payload.companyId,
      codigo: payload.codigo.trim().toUpperCase(),
      nombre: payload.nombre.trim(),
      categoria: payload.categoria,
      fecha_adquisicion: payload.fechaAdquisicion,
      cfdi_uuid: payload.cfdiUuid || null,
      monto_original_inversion: payload.montoOriginalInversion,
      tasa_anual_pct: payload.tasaAnualPct,
      meses_depreciados_previos: priorMonths,
      inpc_adquisicion: inpcAdq,
      inpc_medio_periodo: inpcMedio,
      cuenta_activo_code: payload.cuentaActivoCode || '156-01-001',
      cuenta_dep_acum_code: payload.cuentaDepAcumCode || '171-01-001',
      cuenta_gasto_dep_code: payload.cuentaGastoDepCode || '601-01-006',
      vehicle_cap_type: payload.vehicleCapType ?? null,
      estatus,
      created_at: new Date().toISOString()
    });
    if (error) throw new Error(error.message);
    return this.getFixedAssets(payload.companyId);
  },

  async updateFixedAsset(
    assetId: string,
    payload: UpdateFixedAssetPayload,
    targetYear?: number,
    targetPeriod?: number
  ): Promise<FixedAssetsResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { companyId, effYear, effPeriod } = await executeSupabaseFixedAssetUpdate(
      assetId,
      payload,
      targetYear,
      targetPeriod
    );
    return this.getFixedAssets(companyId, effYear, effPeriod);
  },

  async retireFixedAsset(
    assetId: string,
    payload: { fechaBaja: string; precioVenta: number; generatePoliza?: boolean; cuentaCobroCode?: string; ivaRatePct?: BajaIvaRatePct }
  ): Promise<{ assets: FixedAssetsResponse; poliza: Poliza | null }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { companyId, effYear, effPeriod, poliza } = await executeSupabaseFixedAssetBaja(assetId, payload);
    const assets = await this.getFixedAssets(companyId, effYear, effPeriod);
    return { assets, poliza };
  },

  ...assetRemoval,

  ...periodLocks,

  async generateDepreciationPoliza(companyId: string, year?: number, period?: number): Promise<Poliza> {
    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companies.find((c) => c.id === companyId);
    if (!company) throw new Error(`Empresa no encontrada: ${companyId || 'sin ID'}`);
    const ejercicio = year || company.currentYear || 2026;
    const periodo = period || company.currentPeriod || 10;
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);

    const existing = await supabasePolizas.getPolizas(companyId, ejercicio, periodo);
    if (hasExistingDepreciationPoliza(existing)) {
      throw new Error(
        `Ya existe una póliza de depreciación registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}`
      );
    }

    const faResponse = await this.getFixedAssets(companyId, ejercicio, periodo);
    const history = await fetchSupabaseDepreciationHistoryMap(companyId, faResponse.assets, ejercicio, periodo);
    const periodCtx = {
      ejercicio,
      periodo,
      mesesDepreciadosAlCorteByAssetId: history.mesesAlCorteByAssetId
    };
    const accounts = await supabaseCompaniesAndAccounts.getAccounts(companyId, ejercicio, periodo);
    const mesNombre = MESES_SAT.find((m) => m.periodo === periodo)?.nombre || `M${periodo}`;
    const periodLabel = `${mesNombre} ${ejercicio}`;

    const customInpcEntries = await fetchSupabaseCustomInpcEntries(companyId);
    const plan = buildDepreciationPolizaPlan(faResponse.assets, accounts, periodLabel, periodCtx, customInpcEntries);
    const fecha = getDefaultDateForPeriod(ejercicio, periodo);
    const includedCodes = extractDepreciatedAssetCodes([
      { concepto: plan.polizaConcept, movements: plan.movements }
    ]);

    if (supabase) {
      const rpcDep = await tryDepreciationPolizaAtomicRpc({
        companyId, ejercicio, periodo, fecha, plan, accounts,
        assets: faResponse.assets, includedCodes, periodCtx, customInpcEntries
      });
      if (rpcDep.used && rpcDep.poliza) return rpcDep.poliza;
    }

    const poliza = await supabasePolizas.createPoliza({
      companyId, tipo: plan.polizaType, fecha, ejercicio, periodo,
      concepto: plan.polizaConcept, cfdiUuid: null,
      systemJobKey: `DEPRECIATION:${ejercicio}-${String(periodo).padStart(2, '0')}`,
      movements: plan.movements
    });

    if (supabase) {
      try {
        await applySupabaseAssetPostDepreciationUpdates(
          companyId, faResponse.assets, includedCodes, periodCtx, poliza.id, customInpcEntries
        );
      } catch (err) {
        await supabasePolizas.deletePoliza(poliza.id, { skipAssetRevert: true }).catch(() => {});
        throw err;
      }
    }

    return poliza;
  },

  revertDepreciationForPoliza: (
    companyId: string,
    poliza: Pick<Poliza, 'concepto' | 'origin' | 'movements'> & { id?: string }
  ): Promise<void> => revertSupabaseDepreciationForPoliza(companyId, poliza)
};
