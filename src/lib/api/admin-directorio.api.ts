import { handleResponse, getAuthHeaders, fetchWithTimeout } from './api-helpers';
import type { AdminCompaniesPageQuery, AdminCompanySummary, AdminPaginatedResponse, AdminPlatformMetrics, AdminUsersPageQuery, AdminUserSummary } from '../../shared/admin-types';
import { toQueryString } from './admin-http';

export const adminDirectoryApi = {
  async getAdminMetrics(): Promise<AdminPlatformMetrics> {
    const res = await fetchWithTimeout('/api/admin/metrics', { headers: getAuthHeaders() });
    return handleResponse<AdminPlatformMetrics>(res);
  },

  async getAdminCompanies(): Promise<AdminCompanySummary[]> {
    const res = await fetchWithTimeout('/api/admin/companies', { headers: getAuthHeaders() });
    return handleResponse<AdminCompanySummary[]>(res);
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
    const res = await fetchWithTimeout(`/api/admin/companies/paginated${qs}`, { headers: getAuthHeaders() });
    return handleResponse<AdminPaginatedResponse<AdminCompanySummary>>(res);
  },

  async getAdminUsers(): Promise<AdminUserSummary[]> {
    const res = await fetchWithTimeout('/api/admin/users', { headers: getAuthHeaders() });
    return handleResponse<AdminUserSummary[]>(res);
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
    const res = await fetchWithTimeout(`/api/admin/users/paginated${qs}`, { headers: getAuthHeaders() });
    return handleResponse<AdminPaginatedResponse<AdminUserSummary>>(res);
  },

};
