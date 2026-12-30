import { getAuthHeaders, toQueryString } from './api-helpers';
import { request } from './api-request';
import type { AdminCompaniesPageQuery, AdminCompanySummary, AdminPaginatedResponse, AdminPlatformMetrics, AdminUsersPageQuery, AdminUserSummary } from '../../shared/admin-types';

export const adminDirectoryApi = {
  async getAdminMetrics(): Promise<AdminPlatformMetrics> {
    return request('/api/admin/metrics', { headers: getAuthHeaders() });
  },

  async getAdminCompanies(): Promise<AdminCompanySummary[]> {
    return request('/api/admin/companies', { headers: getAuthHeaders() });
  },

  async getAdminCompaniesPaginated(
    query?: AdminCompaniesPageQuery
  ): Promise<AdminPaginatedResponse<AdminCompanySummary>> {
    const qs = toQueryString({
      page: query?.page,
      pageSize: query?.pageSize,
      search: query?.search,
      ownerType: query?.ownerType,
      fielFilter: query?.fielFilter,
      sortBy: query?.sortBy,
      sortDir: query?.sortDir
    });
    return request(`/api/admin/companies/paginated${qs}`, { headers: getAuthHeaders() });
  },

  async getAdminUsers(): Promise<AdminUserSummary[]> {
    return request('/api/admin/users', { headers: getAuthHeaders() });
  },

  async getAdminUsersPaginated(
    query?: AdminUsersPageQuery
  ): Promise<AdminPaginatedResponse<AdminUserSummary>> {
    const qs = toQueryString({
      page: query?.page,
      pageSize: query?.pageSize,
      search: query?.search,
      status: query?.status,
      role: query?.role
    });
    return request(`/api/admin/users/paginated${qs}`, { headers: getAuthHeaders() });
  }
};
