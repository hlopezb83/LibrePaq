import type { UpdateUserProfileWorkspacePayload } from '../data-client-payloads.types';
import { broadcastMessage, readStoredValue } from '../storage-contracts';
import { fetchWithTimeout, getAuthHeaders } from './api-helpers';
import { jsonBody, request } from './api-request';
import type { AdminBroadcastMessage, AdminCompanyDetail, AdminSatHealthResponse, AdminUserStatusPayload, PlatformRole } from '../../shared/admin-types';
import { adminDirectoryApi } from './admin-directorio.api';
import { adminOperationsApi } from './admin-operaciones.api';

const BROADCAST_STORAGE_KEY = 'librepaq_global_broadcast';

export const adminApi = {
  ...adminDirectoryApi,
  async getActiveBroadcast(): Promise<AdminBroadcastMessage | null> {
    try {
      const res = await fetchWithTimeout('/api/admin/broadcast/active', { headers: getAuthHeaders() });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType && !contentType.includes('application/json')) return null;
      return (await res.json()) as AdminBroadcastMessage | null;
    } catch {
      return null;
    }
  },

  async publishBroadcast(payload: {
    title: string;
    message: string;
    type: 'info' | 'warning' | 'success';
    expiresAt?: string | null;
  }): Promise<AdminBroadcastMessage> {
    return request('/api/admin/broadcast', jsonBody('POST', payload, getAuthHeaders()));
  },

  async clearBroadcast(): Promise<void> {
    await request('/api/admin/broadcast', { method: 'DELETE', headers: getAuthHeaders() });
  },

  async getAdminSatHealth(): Promise<AdminSatHealthResponse> {
    return request('/api/admin/sat-health', { headers: getAuthHeaders() });
  },

  async getAdminCompanyDetail(companyId: string): Promise<AdminCompanyDetail> {
    return request(`/api/admin/companies/${encodeURIComponent(companyId)}/detail`, { headers: getAuthHeaders() });
  },

  async setAdminUserStatus(
    userId: string,
    payload: AdminUserStatusPayload
  ): Promise<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }> {
    return request(
      `/api/admin/users/${encodeURIComponent(userId)}/status`,
      jsonBody('PATCH', payload, getAuthHeaders())
    );
  },

  async setAdminUserRole(
    userId: string,
    platformRole: PlatformRole
  ): Promise<{ userId: string; platformRole: PlatformRole }> {
    return request(
      `/api/admin/users/${encodeURIComponent(userId)}/role`,
      jsonBody('PATCH', { platformRole }, getAuthHeaders())
    );
  },

  async deleteAdminCompany(companyId: string): Promise<{ deleted: boolean; companyId: string }> {
    return request(
      `/api/admin/companies/${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    );
  },

  ...adminOperationsApi,
  getBroadcastMessage(): AdminBroadcastMessage | null {
    try {
      const stored = localStorage.getItem(BROADCAST_STORAGE_KEY);
      if (!stored) return null;
      const parsed = readStoredValue(stored, broadcastMessage);
      if (!parsed?.active) return null;
      if (parsed.expiresAt) {
        const expiresAtMs = new Date(parsed.expiresAt).getTime();
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
          return null;
        }
      }
      return parsed;
    } catch {
      return null;
    }
  },

  setBroadcastMessage(msg: AdminBroadcastMessage | null): void {
    try {
      if (!msg) {
        localStorage.removeItem(BROADCAST_STORAGE_KEY);
      } else {
        localStorage.setItem(BROADCAST_STORAGE_KEY, JSON.stringify(msg));
      }
      window.dispatchEvent(new Event('storage'));
    } catch {
      // ignore
    }
  },

  async updateUserProfileWorkspace(_payload: UpdateUserProfileWorkspacePayload): Promise<void> {
    // Local offline stub
  }
};
