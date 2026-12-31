import type {
  AnnualTaxSummaryResponse,
  SaveAnnualTaxInputsPayload
} from '../../shared/types/annual-tax.types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';

export const annualTaxApi = {
  getAnnualTaxSummary: (companyId: string, ejercicio?: number) => {
    const q = ejercicio ? `?year=${encodeURIComponent(String(ejercicio))}` : '';
    return request<AnnualTaxSummaryResponse>(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax${q}`,
      { headers: getAuthHeaders() }
    );
  },

  saveAnnualTaxInputs: (companyId: string, payload: SaveAnnualTaxInputsPayload) =>
    request<AnnualTaxSummaryResponse>(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax`,
      jsonBody('POST', payload, getAuthHeaders())
    )
};
