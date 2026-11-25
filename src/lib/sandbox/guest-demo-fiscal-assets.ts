import { getDefaultDateForPeriod } from '../../shared/date-utils';
import {
  buildDepreciationPolizaPlan,
  computeAssetPostDepreciationUpdate,
  hasExistingDepreciationPoliza
} from '../../shared/engine/fixed-assets.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import type {
  CustomInpcEntry,
  FixedAssetRecord,
  FixedAssetsResponse,
  Poliza
} from '../../shared/types';
import { guestDemoExtras } from './guest-demo-extras';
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
    return guestDemoExtras.getFixedAssets(asset.companyId);
  },

  async retireFixedAsset(
    assetId: string,
    payload: { fechaBaja: string; precioVenta: number; generatePoliza?: boolean }
  ): Promise<{ assets: FixedAssetsResponse; poliza: Poliza | null }> {
    if (payload.generatePoliza) demoUnsupported('retireFixedAsset(generatePoliza)');
    const asset = requireAsset(assetId);
    if (asset.estatus === 'BAJA') throw new Error('El activo fijo ya fue dado de baja.');
    asset.estatus = 'BAJA';
    asset.fechaBaja = payload.fechaBaja;
    asset.precioVenta = payload.precioVenta;
    return { assets: await guestDemoExtras.getFixedAssets(asset.companyId), poliza: null };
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
  }
};
