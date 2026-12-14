import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { buildDepreciationPolizaPlan, computeAssetPostDepreciationUpdate, hasExistingDepreciationPoliza, type BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import type { FixedAssetRecord, FixedAssetsResponse, Poliza } from '../../shared/types';
import { guestDemoFiscalOps } from './guest-demo-fiscal-ops';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
import { requireDemoCompany, assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';
import { guestDemoFiscalSettings } from './guest-demo-fiscal-settings';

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
    const company = requireDemoCompany(asset.companyId);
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
    const company = requireDemoCompany(companyId);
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

  ...guestDemoFiscalSettings,
};
