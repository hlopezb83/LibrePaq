import type {
  BusinessSegment,
  FinancialStatementsResponse,
  PolizaTemplate,
  PolizaTemplateMovement,
  PolizaType
} from '../../shared/types';
import { fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

const jsonHeaders = () => ({ 'Content-Type': 'application/json', ...getAuthHeaders() });

export const templatesSegmentsApi = {
  listPolizaTemplates: (companyId: string): Promise<PolizaTemplate[]> => {
    if (!companyId) return Promise.resolve([]);
    return fetchWithTimeout(`/api/poliza-templates?companyId=${encodeURIComponent(companyId)}`, {
      headers: getAuthHeaders()
    }).then((r) => handleResponse<PolizaTemplate[]>(r));
  },

  createPolizaTemplate: (payload: {
    companyId: string;
    name: string;
    tipo: PolizaType;
    conceptoDefault: string;
    movementsJson: PolizaTemplateMovement[];
  }): Promise<PolizaTemplate> =>
    fetchWithTimeout('/api/poliza-templates', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<PolizaTemplate>(r)),

  updatePolizaTemplate: (
    id: string,
    payload: {
      companyId: string;
      name: string;
      tipo: PolizaType;
      conceptoDefault: string;
      movementsJson: PolizaTemplateMovement[];
    }
  ): Promise<PolizaTemplate> =>
    fetchWithTimeout(`/api/poliza-templates/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<PolizaTemplate>(r)),

  deletePolizaTemplate: (id: string, companyId: string): Promise<{ deleted: boolean }> =>
    fetchWithTimeout(
      `/api/poliza-templates/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ).then((r) => handleResponse<{ deleted: boolean }>(r)),

  listBusinessSegments: (companyId: string): Promise<BusinessSegment[]> => {
    if (!companyId) return Promise.resolve([]);
    return fetchWithTimeout(`/api/business-segments?companyId=${encodeURIComponent(companyId)}`, {
      headers: getAuthHeaders()
    }).then((r) => handleResponse<BusinessSegment[]>(r));
  },

  createBusinessSegment: (payload: {
    companyId: string;
    code: string;
    name: string;
    parentId?: string | null;
    isActive?: boolean;
  }): Promise<BusinessSegment> =>
    fetchWithTimeout('/api/business-segments', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<BusinessSegment>(r)),

  updateBusinessSegment: (
    id: string,
    payload: {
      companyId: string;
      code: string;
      name: string;
      parentId?: string | null;
      isActive?: boolean;
    }
  ): Promise<BusinessSegment> =>
    fetchWithTimeout(`/api/business-segments/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<BusinessSegment>(r)),

  deleteBusinessSegment: (id: string, companyId: string): Promise<{ deleted: boolean }> =>
    fetchWithTimeout(
      `/api/business-segments/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ).then((r) => handleResponse<{ deleted: boolean }>(r)),

  getSegmentFinancialStatements: (
    companyId: string,
    year: number,
    period: number,
    segmentId: string
  ): Promise<FinancialStatementsResponse> =>
    fetchWithTimeout(
      `/api/reports/by-segment?companyId=${encodeURIComponent(companyId)}&year=${year}&period=${period}&segmentId=${encodeURIComponent(segmentId)}`,
      { headers: getAuthHeaders() }
    ).then((r) => handleResponse<FinancialStatementsResponse>(r))
};
