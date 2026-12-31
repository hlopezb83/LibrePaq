import type {
  InventoryPeriodRecord,
  SaveInventoryPeriodPayload
} from '../../shared/types/cost-of-sales.types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';

export const inventoryApi = {
  getInventoryPeriod: (companyId: string, ejercicio?: number, periodo?: number) => {
    const params = new URLSearchParams();
    if (ejercicio) params.set('year', String(ejercicio));
    if (periodo) params.set('period', String(periodo));
    const qs = params.toString();
    const suffix = qs ? `?${qs}` : '';
    return request<InventoryPeriodRecord>(
      `/api/companies/${encodeURIComponent(companyId)}/inventory-cost${suffix}`,
      { headers: getAuthHeaders() }
    );
  },

  saveInventoryPeriod: (companyId: string, payload: SaveInventoryPeriodPayload) =>
    request<InventoryPeriodRecord>(
      `/api/companies/${encodeURIComponent(companyId)}/inventory-cost`,
      jsonBody('POST', payload, getAuthHeaders())
    )
};
