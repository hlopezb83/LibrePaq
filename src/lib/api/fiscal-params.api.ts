import type { CxcCxpAgingResponse, DiotReportResponse, Efos69BStatus, FiscalWorkpaperResponse, PeriodLock, Poliza, TaxParametersRecord, ThirdPartyRecord } from '../../shared/types';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';
import { fixedAssetsApi } from './activos.api';
import { localSettingsApi } from './parametros-locales.api';
export type { UpdateFixedAssetApiPayload } from './activos.api';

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

  ...fixedAssetsApi,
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

  ...localSettingsApi
};
