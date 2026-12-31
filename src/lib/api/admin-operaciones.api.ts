import { getAuthHeaders, toQueryString } from './api-helpers';
import { jsonBody, jsonHeaders, request } from './api-request';
import type { AdminAuditLogEntry, AdminAuditLogsPageQuery, AdminPaginatedResponse, AdminPlatformAlert, PlatformAlertStatus, WorkspaceQuota, WorkspaceQuotaPayload } from '../../shared/admin-types';

export const adminOperationsApi = {
  async getAdminAuditLogs(limit = 50): Promise<AdminAuditLogEntry[]> {
    return request(
      `/api/admin/audit-logs?limit=${encodeURIComponent(String(limit))}`,
      { headers: getAuthHeaders() }
    );
  },

  async getAdminAuditLogsPaginated(
    query?: AdminAuditLogsPageQuery
  ): Promise<AdminPaginatedResponse<AdminAuditLogEntry>> {
    const qs = toQueryString({
      page: query?.page,
      pageSize: query?.pageSize,
      search: query?.search,
      action: query?.action,
      targetType: query?.targetType
    });
    return request(`/api/admin/audit-logs/paginated${qs}`, { headers: getAuthHeaders() });
  },

  async recordAdminAuditLog(payload: {
    action: string;
    targetType: string;
    targetId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await request('/api/admin/audit-logs', jsonBody('POST', payload, getAuthHeaders()));
  },

  async getWorkspaceQuota(workspaceId: string): Promise<WorkspaceQuota> {
    return request(`/api/admin/workspaces/${encodeURIComponent(workspaceId)}/quota`, { headers: getAuthHeaders() });
  },

  async upsertWorkspaceQuota(workspaceId: string, payload: WorkspaceQuotaPayload): Promise<WorkspaceQuota> {
    return request(
      `/api/admin/workspaces/${encodeURIComponent(workspaceId)}/quota`,
      jsonBody('PUT', payload, getAuthHeaders())
    );
  },

  async getAdminPlatformAlerts(status: 'ALL' | PlatformAlertStatus = 'ALL'): Promise<AdminPlatformAlert[]> {
    return request(`/api/admin/alerts?status=${encodeURIComponent(status)}`, { headers: getAuthHeaders() });
  },

  async runAdminHealthScan(): Promise<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }> {
    return request('/api/admin/alerts/scan', { method: 'POST', headers: jsonHeaders() });
  },

  async updateAdminPlatformAlertStatus(
    alertId: string,
    status: PlatformAlertStatus
  ): Promise<AdminPlatformAlert> {
    return request(
      `/api/admin/alerts/${encodeURIComponent(alertId)}/status`,
      jsonBody('PATCH', { status }, getAuthHeaders())
    );
  }
};
