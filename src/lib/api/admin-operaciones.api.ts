import { handleResponse, getAuthHeaders, fetchWithTimeout } from './api-helpers';
import type { AdminAuditLogEntry, AdminAuditLogsPageQuery, AdminPaginatedResponse, AdminPlatformAlert, PlatformAlertStatus, WorkspaceQuota, WorkspaceQuotaPayload } from '../../shared/admin-types';
import { jsonHeaders, toQueryString } from './admin-http';

export const adminOperationsApi = {
  async getAdminAuditLogs(limit = 50): Promise<AdminAuditLogEntry[]> {
    const res = await fetchWithTimeout(`/api/admin/audit-logs?limit=${encodeURIComponent(String(limit))}`, {
      headers: getAuthHeaders()
    });
    return handleResponse<AdminAuditLogEntry[]>(res);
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
    const res = await fetchWithTimeout(`/api/admin/audit-logs/paginated${qs}`, { headers: getAuthHeaders() });
    return handleResponse<AdminPaginatedResponse<AdminAuditLogEntry>>(res);
  },

  async recordAdminAuditLog(payload: {
    action: string;
    targetType: string;
    targetId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const res = await fetchWithTimeout('/api/admin/audit-logs', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    });
    await handleResponse<{ ok?: boolean }>(res);
  },

  async getWorkspaceQuota(workspaceId: string): Promise<WorkspaceQuota> {
    const res = await fetchWithTimeout(`/api/admin/workspaces/${encodeURIComponent(workspaceId)}/quota`, {
      headers: getAuthHeaders()
    });
    return handleResponse<WorkspaceQuota>(res);
  },

  async upsertWorkspaceQuota(workspaceId: string, payload: WorkspaceQuotaPayload): Promise<WorkspaceQuota> {
    const res = await fetchWithTimeout(`/api/admin/workspaces/${encodeURIComponent(workspaceId)}/quota`, {
      method: 'PUT',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    });
    return handleResponse<WorkspaceQuota>(res);
  },

  async getAdminPlatformAlerts(status: 'ALL' | PlatformAlertStatus = 'ALL'): Promise<AdminPlatformAlert[]> {
    const res = await fetchWithTimeout(`/api/admin/alerts?status=${encodeURIComponent(status)}`, {
      headers: getAuthHeaders()
    });
    return handleResponse<AdminPlatformAlert[]>(res);
  },

  async runAdminHealthScan(): Promise<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }> {
    const res = await fetchWithTimeout('/api/admin/alerts/scan', {
      method: 'POST',
      headers: jsonHeaders()
    });
    return handleResponse<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }>(res);
  },

  async updateAdminPlatformAlertStatus(
    alertId: string,
    status: PlatformAlertStatus
  ): Promise<AdminPlatformAlert> {
    const res = await fetchWithTimeout(`/api/admin/alerts/${encodeURIComponent(alertId)}/status`, {
      method: 'PATCH',
      headers: jsonHeaders(),
      body: JSON.stringify({ status })
    });
    return handleResponse<AdminPlatformAlert>(res);
  },

};
