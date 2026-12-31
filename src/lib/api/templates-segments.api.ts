import type { PolizaTemplateInput, BusinessSegmentInput } from '../../shared/types/segments-templates.types';
import type { BusinessSegment, FinancialStatementsResponse, PolizaTemplate } from '../../shared/types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';

export const templatesSegmentsApi = {
  listPolizaTemplates: (companyId: string): Promise<PolizaTemplate[]> => {
    if (!companyId) return Promise.resolve([]);
    return request(
      `/api/poliza-templates?companyId=${encodeURIComponent(companyId)}`,
      { headers: getAuthHeaders() }
    );
  },

  createPolizaTemplate: (payload: PolizaTemplateInput): Promise<PolizaTemplate> =>
    request('/api/poliza-templates', jsonBody('POST', payload, getAuthHeaders())),

  updatePolizaTemplate: (
    id: string,
    payload: PolizaTemplateInput
  ): Promise<PolizaTemplate> =>
    request(`/api/poliza-templates/${encodeURIComponent(id)}`, jsonBody('PUT', payload, getAuthHeaders())),

  deletePolizaTemplate: (id: string, companyId: string): Promise<{ deleted: boolean }> =>
    request(
      `/api/poliza-templates/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ),

  listBusinessSegments: (companyId: string): Promise<BusinessSegment[]> => {
    if (!companyId) return Promise.resolve([]);
    return request(
      `/api/business-segments?companyId=${encodeURIComponent(companyId)}`,
      { headers: getAuthHeaders() }
    );
  },

  createBusinessSegment: (payload: BusinessSegmentInput): Promise<BusinessSegment> =>
    request('/api/business-segments', jsonBody('POST', payload, getAuthHeaders())),

  updateBusinessSegment: (
    id: string,
    payload: BusinessSegmentInput
  ): Promise<BusinessSegment> =>
    request(`/api/business-segments/${encodeURIComponent(id)}`, jsonBody('PUT', payload, getAuthHeaders())),

  deleteBusinessSegment: (id: string, companyId: string): Promise<{ deleted: boolean }> =>
    request(
      `/api/business-segments/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ),

  getSegmentFinancialStatements: (
    companyId: string,
    year: number,
    period: number,
    segmentId: string
  ): Promise<FinancialStatementsResponse> =>
    request(
      `/api/reports/by-segment?companyId=${encodeURIComponent(companyId)}&year=${year}&period=${period}&segmentId=${encodeURIComponent(segmentId)}`,
      { headers: getAuthHeaders() }
    )
};
