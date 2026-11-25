import type { FixedAssetsResponse, Poliza } from '../../shared/types';
import type { BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import {
  deleteCustomInpcEntry,
  listCustomInpcEntries,
  upsertCustomInpcEntry
} from '../supabase/supabase-custom-inpc';
import { fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

/**
 * Operaciones fiscales/activos que antes se invocaban con fetch/supabase directo desde los hooks.
 * Centralizarlas en `apiClient` permite que el modo Demo (guest) las intercepte.
 */
export const fiscalLocalOpsApi = {
  deleteThirdParty: (_companyId: string, thirdPartyId: string) =>
    fetchWithTimeout(`/api/third-parties/${encodeURIComponent(thirdPartyId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  retireFixedAsset: (
    assetId: string,
    payload: {
      fechaBaja: string;
      precioVenta: number;
      generatePoliza?: boolean;
      cuentaCobroCode?: string;
      ivaRatePct?: BajaIvaRatePct;
    }
  ) =>
    fetchWithTimeout(`/api/fixed-assets/${encodeURIComponent(assetId)}/baja`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<{ assets: FixedAssetsResponse; poliza: Poliza | null }>(r)),

  listCustomInpcEntries,
  upsertCustomInpcEntry,
  deleteCustomInpcEntry
};
