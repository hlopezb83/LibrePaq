import type { CreateFixedAssetInput, UpdateFixedAssetPayload } from '../../shared/types/period-assets.types';
import type { FixedAssetsResponse, Poliza } from '../../shared/types';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';
export type UpdateFixedAssetApiPayload = UpdateFixedAssetPayload;

export const fixedAssetsApi = {
  getFixedAssets: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/fixed-assets?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<FixedAssetsResponse>(r)
    ),

  createFixedAsset: (payload: CreateFixedAssetInput) =>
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

};
