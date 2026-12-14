import type { FixedAssetCategory, FixedAssetRecord, FixedAssetsResponse, Poliza, VehicleCapType } from '../../shared/types';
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

export const fixedAssetsApi = {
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

};
