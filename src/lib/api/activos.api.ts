import type { CreateFixedAssetInput, UpdateFixedAssetPayload } from '../../shared/types/period-assets.types';
import type { FixedAssetsResponse, Poliza } from '../../shared/types';
import { buildPeriodQuery } from './api-helpers';
import { jsonBody, jsonHeaders, request } from './api-request';
export type UpdateFixedAssetApiPayload = UpdateFixedAssetPayload;

export const fixedAssetsApi = {
  getFixedAssets: (companyId: string, year?: number, period?: number) =>
    request<FixedAssetsResponse>(`/api/fixed-assets?${buildPeriodQuery(companyId, year, period)}`),

  createFixedAsset: (payload: CreateFixedAssetInput) =>
    request<FixedAssetsResponse>('/api/fixed-assets', jsonBody('POST', payload)),

  updateFixedAsset: (
    assetId: string,
    payload: UpdateFixedAssetApiPayload,
    targetYear?: number,
    targetPeriod?: number
  ) =>
    request<FixedAssetsResponse>(`/api/fixed-assets/${encodeURIComponent(assetId)}`, {
      method: 'PUT', headers: jsonHeaders(),
      body: JSON.stringify({ ...payload, year: targetYear, period: targetPeriod })
    }),

  deleteFixedAsset: (assetId: string) =>
    request<{ deleted: boolean }>(`/api/fixed-assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' }),

  generateDepreciationPoliza: (companyId: string, year?: number, period?: number) =>
    request<Poliza>('/api/fixed-assets/depreciation-poliza', jsonBody('POST', { companyId, year, period }))
};
