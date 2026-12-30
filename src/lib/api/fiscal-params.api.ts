import type { SaveTaxParametersPayload } from '../../shared/types/workpaper.types';
import type { PeriodLockInput } from '../../shared/types/fiscal.types';
import type { CxcCxpAgingResponse, DiotReportResponse, Efos69BStatus, FiscalWorkpaperResponse, PeriodLock, Poliza, TaxParametersRecord, ThirdPartyRecord } from '../../shared/types';
import { buildPeriodQuery, getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';
import { fixedAssetsApi } from './activos.api';
import { localSettingsApi } from './parametros-locales.api';
export type { UpdateFixedAssetApiPayload } from './activos.api';

export const fiscalParamsApi = {
  getDiotReport: (companyId: string, year?: number, period?: number) =>
    request<DiotReportResponse>(`/api/diot?${buildPeriodQuery(companyId, year, period)}`),

  getPeriodLock: (companyId: string, year?: number, period?: number) =>
    request<PeriodLock>(`/api/period-locks?${buildPeriodQuery(companyId, year, period)}`),

  getPeriodLocksByYear: (companyId: string, ejercicio: number): Promise<PeriodLock[]> =>
    Promise.all(
      Array.from({ length: 13 }, (_, idx) =>
        request<PeriodLock>(
          `/api/period-locks?${buildPeriodQuery(companyId, ejercicio, idx + 1)}`,
          { headers: getAuthHeaders() }
        )
      )
    ),

  setPeriodLock: (payload: PeriodLockInput) =>
    request<PeriodLock>('/api/period-locks', jsonBody('POST', payload)),

  getThirdParties: (companyId: string) =>
    request<ThirdPartyRecord[]>(`/api/third-parties?companyId=${encodeURIComponent(companyId)}`),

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
    request<ThirdPartyRecord>('/api/third-parties', jsonBody('POST', payload)),

  ...fixedAssetsApi,
  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) =>
    request<FiscalWorkpaperResponse>(`/api/fiscal-workpaper?${buildPeriodQuery(companyId, year, period)}`),

  getTaxParameters: (companyId: string, year?: number, period?: number) =>
    request<TaxParametersRecord>(
      `/api/fiscal-workpaper/parameters?companyId=${encodeURIComponent(companyId)}${
        year !== undefined ? `&year=${year}` : ''
      }${period !== undefined ? `&period=${period}` : ''}`
    ),

  saveTaxParameters: (payload: SaveTaxParametersPayload) =>
    request<TaxParametersRecord>('/api/fiscal-workpaper/parameters', jsonBody('PUT', payload)),

  generateTaxProvisionPoliza: (companyId: string, year?: number, period?: number) =>
    request<Poliza>('/api/fiscal-workpaper/provision-poliza', jsonBody('POST', { companyId, year, period })),

  generateExchangePoliza: (companyId: string, year?: number, period?: number) =>
    request<Poliza>('/api/fiscal-workpaper/exchange-poliza', jsonBody('POST', { companyId, year, period })),

  getCxcCxpAging: (companyId: string, asOfIso?: string) =>
    request<CxcCxpAgingResponse>(
      `/api/companies/${encodeURIComponent(companyId)}/cxc-cxp${asOfIso ? `?asOf=${encodeURIComponent(asOfIso)}` : ''}`
    ),

  ...localSettingsApi
};
