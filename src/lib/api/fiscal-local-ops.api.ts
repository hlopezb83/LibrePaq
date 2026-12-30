import type { RetireFixedAssetInput } from '../../shared/types/period-assets.types';
import type { Sat69BRecord } from '../../shared/sat-69b';
import type { CustomInpcEntry, FixedAssetsResponse, Poliza } from '../../shared/types';
import type { FiscalLossCarryforward, CustomInpcInput } from '../../shared/types/fiscal-annual.types';
import type { Cloud69BMatch } from '../data-client.types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';
import { upsert69BBatchToLocalServer } from './sat-69b.api';

/**
 * Operaciones fiscales/activos locales sin acoplamiento a módulos de Supabase.
 */
export const fiscalLocalOpsApi = {
  deleteThirdParty: (_companyId: string, thirdPartyId: string) =>
    request<{ deleted: boolean }>(
      `/api/third-parties/${encodeURIComponent(thirdPartyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ),

  retireFixedAsset: (
    assetId: string,
    payload: RetireFixedAssetInput
  ) =>
    request<{ assets: FixedAssetsResponse; poliza: Poliza | null }>(
      `/api/fixed-assets/${encodeURIComponent(assetId)}/baja`,
      jsonBody('POST', payload, getAuthHeaders())
    ),

  listCustomInpcEntries: (companyId: string): Promise<CustomInpcEntry[]> => {
    if (!companyId) return Promise.resolve([]);
    return request(`/api/custom-inpc?companyId=${encodeURIComponent(companyId)}`, { headers: getAuthHeaders() });
  },

  upsertCustomInpcEntry: (payload: CustomInpcInput): Promise<CustomInpcEntry> => {
    if (!Number.isFinite(payload.inpcValue) || payload.inpcValue <= 0) {
      return Promise.reject(new Error('El valor INPC debe ser mayor a cero.'));
    }
    return request<CustomInpcEntry>('/api/custom-inpc', jsonBody('PUT', payload, getAuthHeaders()));
  },

  deleteCustomInpcEntry: async (companyId: string, year: number, month: number): Promise<void> => {
    await request(
      `/api/custom-inpc?companyId=${encodeURIComponent(companyId)}&year=${year}&month=${month}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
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
    request(`/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`, { headers: getAuthHeaders() }),

  upsertFiscalLoss: (
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & {
      id?: string;
      ejercicio?: number;
    }
  ): Promise<FiscalLossCarryforward[]> =>
    request(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`,
      jsonBody('POST', payload, getAuthHeaders())
    ),

  deleteFiscalLoss: (
    companyId: string,
    lossId: string,
    ejercicio?: number
  ): Promise<FiscalLossCarryforward[]> => {
    const q = ejercicio ? `?year=${encodeURIComponent(String(ejercicio))}` : '';
    return request<FiscalLossCarryforward[]>(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses/${encodeURIComponent(lossId)}${q}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
  }
};
