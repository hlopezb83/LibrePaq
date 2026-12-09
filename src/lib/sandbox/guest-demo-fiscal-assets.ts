import { getDefaultDateForPeriod } from '../../shared/date-utils';
import {
  buildDepreciationPolizaPlan,
  computeAssetPostDepreciationUpdate,
  hasExistingDepreciationPoliza,
  type BajaIvaRatePct
} from '../../shared/engine/fixed-assets.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { MESES_SAT } from '../../shared/sat-constants';
import type {
  CustomInpcEntry,
  FixedAssetRecord,
  FixedAssetsResponse,
  Poliza
} from '../../shared/types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import type { DeliverableBrandingConfig, DofRateLookupResult, PayrollPeriodSettingsRecord } from '../data-client.types';
import { readLocalDeliverableBranding, writeLocalDeliverableBranding } from '../deliverable-branding';
import { resolveDofMonthlyFallback } from '../dof-rates';
import {
  normalizePayrollSettingsRecord,
  readLocalPayrollSettings,
  writeLocalPayrollSettings
} from '../payroll-settings-storage';
import { guestDemoFiscalOps } from './guest-demo-fiscal-ops';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
import { assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';

type FixedAssetEditable = Partial<
  Pick<
    FixedAssetRecord,
    | 'codigo' | 'nombre' | 'categoria' | 'fechaAdquisicion' | 'montoOriginalInversion' | 'tasaAnualPct'
    | 'mesesDepreciadosPrevios' | 'inpcAdquisicion' | 'inpcMedioPeriodo' | 'estatus' | 'vehicleCapType'
  >
>;

function demoUnsupported(op: string): never {
  throw new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${op}" requiere conexión a la nube.`);
}

function resolveCompany(companyId: string) {
  const s = getGuestDemoState();
  const company = s.companies.find((c) => c.id === companyId) ?? s.companies[0];
  if (!company) throw new Error('Empresa demo no encontrada');
  return company;
}

function requireAsset(assetId: string): FixedAssetRecord {
  const asset = getGuestDemoState().fixedAssets.find((a) => a.id === assetId);
  if (!asset) throw new Error('Activo fijo no encontrado en el demo.');
  return asset;
}

export const guestDemoFiscalAssets = {
  async deleteThirdParty(companyId: string, thirdPartyId: string): Promise<{ deleted: boolean }> {
    const s = getGuestDemoState();
    const before = s.thirdParties.length;
    s.thirdParties = s.thirdParties.filter((t) => !(t.companyId === companyId && t.id === thirdPartyId));
    return { deleted: s.thirdParties.length < before };
  },

  async updateFixedAsset(
    assetId: string,
    payload: FixedAssetEditable,
    targetYear?: number,
    targetPeriod?: number
  ): Promise<FixedAssetsResponse> {
    const asset = requireAsset(assetId);
    const company = resolveCompany(asset.companyId);
    assertDemoPeriodOpen(asset.companyId, targetYear ?? company.currentYear, targetPeriod ?? company.currentPeriod);
    for (const [key, value] of Object.entries(payload)) {
      if (value !== undefined) Object.assign(asset, { [key]: value });
    }
    return guestDemoFiscalOps.getFixedAssets(asset.companyId);
  },

  async retireFixedAsset(
    assetId: string,
    payload: {
      fechaBaja: string;
      precioVenta: number;
      generatePoliza?: boolean;
      cuentaCobroCode?: string;
      ivaRatePct?: BajaIvaRatePct;
    }
  ): Promise<{ assets: FixedAssetsResponse; poliza: Poliza | null }> {
    if (payload.generatePoliza) demoUnsupported('retireFixedAsset(generatePoliza)');
    const asset = requireAsset(assetId);
    if (asset.estatus === 'BAJA') throw new Error('El activo fijo ya fue dado de baja.');
    asset.estatus = 'BAJA';
    asset.fechaBaja = payload.fechaBaja;
    asset.precioVenta = payload.precioVenta;
    return { assets: await guestDemoFiscalOps.getFixedAssets(asset.companyId), poliza: null };
  },

  async generateDepreciationPoliza(companyId: string, year?: number, period?: number): Promise<Poliza> {
    const company = resolveCompany(companyId);
    const ejercicio = year || company.currentYear;
    const periodo = period || company.currentPeriod;
    assertDemoPeriodOpen(company.id, ejercicio, periodo);
    const existing = await guestDemoPolizasCfdi.getPolizas(company.id, ejercicio, periodo);
    if (hasExistingDepreciationPoliza(existing)) {
      throw new Error(`Ya existe una póliza de depreciación registrada para ${ejercicio}-${String(periodo).padStart(2, '0')}`);
    }
    const s = getGuestDemoState();
    const assets = s.fixedAssets.filter((a) => a.companyId === company.id);
    const accounts = s.accounts.filter((a) => a.companyId === company.id);
    const mes = MESES_SAT.find((m) => m.periodo === periodo)?.nombre ?? `M${periodo}`;
    const plan = buildDepreciationPolizaPlan(assets, accounts, `${mes} ${ejercicio}`, { ejercicio, periodo });
    const poliza = await guestDemoPolizasCfdi.createPoliza({
      companyId: company.id,
      tipo: plan.polizaType,
      fecha: getDefaultDateForPeriod(ejercicio, periodo),
      ejercicio,
      periodo,
      concepto: plan.polizaConcept,
      movements: plan.movements
    });
    const included = new Set(plan.movements.map((m) => m.referencia));
    for (const asset of assets) {
      if (!included.has(`DEP-${asset.codigo}`)) continue;
      const next = computeAssetPostDepreciationUpdate(asset, { ejercicio, periodo });
      if (next) Object.assign(asset, next);
    }
    return poliza;
  },

  async listCustomInpcEntries(companyId: string): Promise<CustomInpcEntry[]> {
    return getGuestDemoState().customInpcEntries.filter((e) => e.companyId === companyId);
  },

  async upsertCustomInpcEntry(payload: {
    companyId: string;
    year: number;
    month: number;
    inpcValue: number;
    source?: string;
  }): Promise<CustomInpcEntry> {
    if (!Number.isFinite(payload.inpcValue) || payload.inpcValue <= 0) {
      throw new Error('El INPC debe ser un número mayor a cero.');
    }
    if (!Number.isInteger(payload.month) || payload.month < 1 || payload.month > 12) {
      throw new Error('El mes del INPC debe estar entre 1 y 12.');
    }
    const s = getGuestDemoState();
    const entry: CustomInpcEntry = {
      companyId: payload.companyId,
      year: payload.year,
      month: payload.month,
      inpcValue: payload.inpcValue,
      source: payload.source ?? 'MANUAL',
      updatedAt: new Date().toISOString()
    };
    s.customInpcEntries = [
      ...s.customInpcEntries.filter(
        (e) => !(e.companyId === entry.companyId && e.year === entry.year && e.month === entry.month)
      ),
      entry
    ];
    return entry;
  },

  async deleteCustomInpcEntry(companyId: string, year: number, month: number): Promise<void> {
    const s = getGuestDemoState();
    s.customInpcEntries = s.customInpcEntries.filter(
      (e) => !(e.companyId === companyId && e.year === year && e.month === month)
    );
  },

  async checkCatalogReplaceEligibility(
    companyId: string
  ): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
    const s = getGuestDemoState();
    const hasPolizas = s.polizas.some((p) => p.companyId === companyId);
    const hasBankLines = s.bankLines.some((l) => l.companyId === companyId);
    return { canReplace: !hasPolizas && !hasBankLines, hasPolizas, hasBankLines };
  },

  async listFiscalLosses(companyId: string): Promise<FiscalLossCarryforward[]> {
    return getGuestDemoState()
      .fiscalLosses.filter((l) => l.companyId === companyId)
      .sort((a, b) => a.lossYear - b.lossYear);
  },

  async upsertFiscalLoss(
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & {
      id?: string;
      ejercicio?: number;
    }
  ): Promise<FiscalLossCarryforward[]> {
    const comp = resolveCompany(companyId);
    assertDemoPeriodOpen(companyId, payload.ejercicio ?? comp.currentYear, 12);
    const origCents = toCents(payload.originalAmount);
    const appCents = toCents(payload.appliedAmount);
    if (origCents < 0 || appCents < 0) {
      throw new Error('Los montos de pérdida fiscal no pueden ser negativos.');
    }
    const remCents =
      payload.remainingAmount !== undefined
        ? toCents(payload.remainingAmount)
        : Math.max(0, origCents - appCents);
    const s = getGuestDemoState();
    const id = payload.id || `flc_${companyId}_${payload.lossYear}`;
    const next: FiscalLossCarryforward = {
      id,
      companyId,
      lossYear: Math.round(payload.lossYear),
      originalAmount: fromCents(origCents),
      appliedAmount: fromCents(appCents),
      remainingAmount: fromCents(remCents),
      inpcFirstUpdateMonth: payload.inpcFirstUpdateMonth ?? null,
      inpcLastApplied: payload.inpcLastApplied ?? null,
      notes: payload.notes ?? '',
      updatedAt: new Date().toISOString()
    };
    s.fiscalLosses = [...s.fiscalLosses.filter((l) => l.id !== id), next];
    return this.listFiscalLosses(companyId);
  },

  async deleteFiscalLoss(
    companyId: string,
    lossId: string,
    ejercicio?: number
  ): Promise<FiscalLossCarryforward[]> {
    const comp = resolveCompany(companyId);
    assertDemoPeriodOpen(companyId, ejercicio ?? comp.currentYear, 12);
    const s = getGuestDemoState();
    s.fiscalLosses = s.fiscalLosses.filter((l) => !(l.companyId === companyId && l.id === lossId));
    return this.listFiscalLosses(companyId);
  },

  async getPayrollPeriodSettings(
    companyId: string,
    ejercicio: number,
    periodo: number
  ): Promise<PayrollPeriodSettingsRecord> {
    return readLocalPayrollSettings(companyId, ejercicio, periodo);
  },

  async savePayrollPeriodSettings(
    payload: PayrollPeriodSettingsRecord
  ): Promise<PayrollPeriodSettingsRecord> {
    const normalized = normalizePayrollSettingsRecord(payload);
    assertDemoPeriodOpen(normalized.companyId, normalized.ejercicio, normalized.periodo);
    writeLocalPayrollSettings(normalized);
    return normalized;
  },

  async loadDeliverableBranding(
    companyId: string,
    options?: { organizationId?: string | null; year?: number; period?: number }
  ): Promise<DeliverableBrandingConfig> {
    return readLocalDeliverableBranding(companyId, options);
  },

  async saveDeliverableBranding(
    companyId: string,
    config: DeliverableBrandingConfig,
    options?: {
      isReadOnly?: boolean;
      organizationId?: string | null;
      saveAtOrgLevel?: boolean;
      year?: number;
      period?: number;
    }
  ): Promise<{ savedToCloud: boolean }> {
    if (!companyId || options?.isReadOnly) return { savedToCloud: false };
    writeLocalDeliverableBranding(companyId, config, options);
    return { savedToCloud: false };
  },

  async fetchDofUsdRateForDate(isoDate: string): Promise<DofRateLookupResult> {
    return resolveDofMonthlyFallback(isoDate);
  }
};
