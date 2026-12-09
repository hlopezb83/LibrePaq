import type { BajaIvaRatePct } from '../../shared/engine/fixed-assets.engine';
import type { Sat69BRecord } from '../../shared/sat-69b';
import type { CustomInpcEntry, FixedAssetsResponse, Poliza } from '../../shared/types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import type { Cloud69BMatch } from '../data-client.types';
import { fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';
import { upsert69BBatchToLocalServer } from './sat-69b.api';

/**
 * Operaciones fiscales/activos locales sin acoplamiento a módulos de Supabase.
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

  listCustomInpcEntries: (companyId: string): Promise<CustomInpcEntry[]> => {
    if (!companyId) return Promise.resolve([]);
    return fetchWithTimeout(`/api/custom-inpc?companyId=${encodeURIComponent(companyId)}`, {
      headers: getAuthHeaders()
    }).then((r) => handleResponse<CustomInpcEntry[]>(r));
  },

  upsertCustomInpcEntry: (payload: {
    companyId: string;
    year: number;
    month: number;
    inpcValue: number;
    source?: string;
  }): Promise<CustomInpcEntry> => {
    if (!Number.isFinite(payload.inpcValue) || payload.inpcValue <= 0) {
      return Promise.reject(new Error('El valor INPC debe ser mayor a cero.'));
    }
    return fetchWithTimeout('/api/custom-inpc', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<CustomInpcEntry>(r));
  },

  deleteCustomInpcEntry: async (companyId: string, year: number, month: number): Promise<void> => {
    const res = await fetchWithTimeout(
      `/api/custom-inpc?companyId=${encodeURIComponent(companyId)}&year=${year}&month=${month}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
    await handleResponse<{ deleted: boolean }>(res);
  },

  checkRfcsAgainstCloud69B: async (
    _rfcs: string[],
    _companyId?: string
  ): Promise<{ checkedCount: number; matches: Cloud69BMatch[] }> => ({
    checkedCount: 0,
    matches: []
  }),

  upsert69BBatchToCloud: (
    records: Sat69BRecord[],
    opts?: { companyId?: string; onProgress?: (done: number, total: number) => void }
  ): Promise<{ upsertedCount: number }> =>
    upsert69BBatchToLocalServer(records, opts?.onProgress),

  listFiscalLosses: (companyId: string): Promise<FiscalLossCarryforward[]> =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`, {
      headers: getAuthHeaders()
    }).then((r) => handleResponse<FiscalLossCarryforward[]>(r)),

  upsertFiscalLoss: (
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & {
      id?: string;
      ejercicio?: number;
    }
  ): Promise<FiscalLossCarryforward[]> =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<FiscalLossCarryforward[]>(r)),

  deleteFiscalLoss: (
    companyId: string,
    lossId: string,
    ejercicio?: number
  ): Promise<FiscalLossCarryforward[]> => {
    const q = ejercicio ? `?year=${encodeURIComponent(String(ejercicio))}` : '';
    return fetchWithTimeout(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses/${encodeURIComponent(lossId)}${q}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ).then((r) => handleResponse<FiscalLossCarryforward[]>(r));
  }
};
