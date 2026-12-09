import type {
  CxcCxpAgingResponse,
  DiotReportResponse,
  Efos69BStatus,
  FiscalWorkpaperResponse,
  FixedAssetCategory,
  FixedAssetRecord,
  FixedAssetsResponse,
  PeriodLock,
  Poliza,
  TaxParametersRecord,
  ThirdPartyRecord,
  VehicleCapType
} from '../../shared/types';
import type { PayrollPeriodSettingsRecord } from '../data-client.types';
import {
  readLocalDeliverableBranding,
  writeLocalDeliverableBranding,
  type DeliverableBrandingConfig
} from '../deliverable-branding';
import { resolveDofMonthlyFallback, type DofRateLookupResult } from '../dof-rates';
import {
  normalizePayrollSettingsRecord,
  readLocalPayrollSettings,
  writeLocalPayrollSettings
} from '../payroll-settings-storage';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

export interface UpdateFixedAssetApiPayload {
  codigo?: string;
  nombre?: string;
  categoria?: FixedAssetCategory;
  fechaAdquisicion?: string;
  montoOriginalInversion?: number;
  tasaAnualPct?: number;
  mesesDepreciadosPrevios?: number;
  inpcAdquisicion?: number;
  inpcMedioPeriodo?: number;
  estatus?: FixedAssetRecord['estatus'];
  vehicleCapType?: VehicleCapType | null;
}

export const fiscalParamsApi = {
  getDiotReport: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/diot?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<DiotReportResponse>(r)
    ),

  getPeriodLock: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/period-locks?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<PeriodLock>(r)
    ),

  getPeriodLocksByYear: (companyId: string, ejercicio: number): Promise<PeriodLock[]> =>
    Promise.all(
      Array.from({ length: 13 }, (_, idx) =>
        fetchWithTimeout(`/api/period-locks?${buildPeriodQuery(companyId, ejercicio, idx + 1)}`, {
          headers: getAuthHeaders()
        }).then((r) => handleResponse<PeriodLock>(r))
      )
    ),

  setPeriodLock: (payload: {
    companyId: string;
    ejercicio: number;
    periodo: number;
    isLocked: boolean;
    notes?: string;
  }) =>
    fetchWithTimeout('/api/period-locks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<PeriodLock>(r)),

  getThirdParties: (companyId: string) =>
    fetchWithTimeout(`/api/third-parties?companyId=${encodeURIComponent(companyId)}`).then((r) =>
      handleResponse<ThirdPartyRecord[]>(r)
    ),

  saveThirdParty: (payload: {
    id?: string | null;
    companyId: string;
    rfc: string;
    nombre: string;
    rol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS';
    cuentaOperacionCode: string;
    cuentaContrapartidaCode: string;
    tipoTerceroDiot: '04' | '05' | '15';
    tipoOperacionDiot: '02' | '03' | '06' | '07' | '08' | '85' | '87';
    tasaIvaDefault: 16 | 8 | 0;
    estatus69B: Efos69BStatus;
    idFiscal?: string | null;
    pais?: string | null;
    jurisdiccionFiscal?: string | null;
    regionFronteriza?: 'NORTE' | 'SUR';
    deductiblePct?: number;
    art5IvaClassification?: 'GRAVADO' | 'EXENTO' | 'MIXTO' | null;
  }) =>
    fetchWithTimeout('/api/third-parties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<ThirdPartyRecord>(r)),

  getFixedAssets: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/fixed-assets?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<FixedAssetsResponse>(r)
    ),

  createFixedAsset: (payload: {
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
  }) =>
    fetchWithTimeout('/api/fixed-assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<FixedAssetsResponse>(r)),

  updateFixedAsset: (
    assetId: string,
    payload: UpdateFixedAssetApiPayload,
    targetYear?: number,
    targetPeriod?: number
  ) =>
    fetchWithTimeout(`/api/fixed-assets/${encodeURIComponent(assetId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...payload, year: targetYear, period: targetPeriod })
    }).then((r) => handleResponse<FixedAssetsResponse>(r)),

  deleteFixedAsset: (assetId: string) =>
    fetchWithTimeout(`/api/fixed-assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  generateDepreciationPoliza: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout('/api/fixed-assets/depreciation-poliza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, year, period })
    }).then((r) => handleResponse<Poliza>(r)),

  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/fiscal-workpaper?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<FiscalWorkpaperResponse>(r)
    ),

  getTaxParameters: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(
      `/api/fiscal-workpaper/parameters?companyId=${encodeURIComponent(companyId)}${
        year !== undefined ? `&year=${year}` : ''
      }${period !== undefined ? `&period=${period}` : ''}`
    ).then((r) => handleResponse<TaxParametersRecord>(r)),

  saveTaxParameters: (payload: {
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
  }) =>
    fetchWithTimeout('/api/fiscal-workpaper/parameters', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<TaxParametersRecord>(r)),

  generateTaxProvisionPoliza: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout('/api/fiscal-workpaper/provision-poliza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, year, period })
    }).then((r) => handleResponse<Poliza>(r)),

  generateExchangePoliza: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout('/api/fiscal-workpaper/exchange-poliza', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, year, period })
    }).then((r) => handleResponse<Poliza>(r)),

  getCxcCxpAging: (companyId: string, asOfIso?: string) =>
    fetchWithTimeout(
      `/api/companies/${encodeURIComponent(companyId)}/cxc-cxp${asOfIso ? `?asOf=${encodeURIComponent(asOfIso)}` : ''}`
    ).then((r) => handleResponse<CxcCxpAgingResponse>(r)),

  getPayrollPeriodSettings: async (
    companyId: string,
    ejercicio: number,
    periodo: number
  ): Promise<PayrollPeriodSettingsRecord> => readLocalPayrollSettings(companyId, ejercicio, periodo),

  savePayrollPeriodSettings: async (
    payload: PayrollPeriodSettingsRecord
  ): Promise<PayrollPeriodSettingsRecord> => {
    const normalized = normalizePayrollSettingsRecord(payload);
    writeLocalPayrollSettings(normalized);
    return normalized;
  },

  loadDeliverableBranding: async (
    companyId: string,
    options?: { organizationId?: string | null; year?: number; period?: number }
  ): Promise<DeliverableBrandingConfig> => readLocalDeliverableBranding(companyId, options),

  saveDeliverableBranding: async (
    companyId: string,
    config: DeliverableBrandingConfig,
    options?: {
      isReadOnly?: boolean;
      organizationId?: string | null;
      saveAtOrgLevel?: boolean;
      year?: number;
      period?: number;
    }
  ): Promise<{ savedToCloud: boolean }> => {
    if (!companyId || options?.isReadOnly) return { savedToCloud: false };
    writeLocalDeliverableBranding(companyId, config, options);
    return { savedToCloud: false };
  },

  fetchDofUsdRateForDate: async (isoDate: string): Promise<DofRateLookupResult> =>
    resolveDofMonthlyFallback(isoDate)
};
