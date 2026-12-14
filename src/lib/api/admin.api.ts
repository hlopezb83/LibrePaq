import { broadcastMessage, readStoredValue } from '../storage-contracts';
import { handleResponse, getAuthHeaders, fetchWithTimeout } from './api-helpers';
import type { AdminBroadcastMessage, AdminCompanyDetail, AdminSatHealthResponse, AdminUserStatusPayload, PlatformRole } from '../../shared/admin-types';
import { jsonHeaders } from './admin-http';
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
    const res = await fetchWithTimeout('/api/admin/broadcast', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    });
    return handleResponse<AdminBroadcastMessage>(res);
  },

  async clearBroadcast(): Promise<void> {
    const res = await fetchWithTimeout('/api/admin/broadcast', {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    await handleResponse<{ ok?: boolean }>(res);
  },

  async getAdminSatHealth(): Promise<AdminSatHealthResponse> {
    const res = await fetchWithTimeout('/api/admin/sat-health', { headers: getAuthHeaders() });
    return handleResponse<AdminSatHealthResponse>(res);
  },

  async getAdminCompanyDetail(companyId: string): Promise<AdminCompanyDetail> {
    const res = await fetchWithTimeout(`/api/admin/companies/${encodeURIComponent(companyId)}/detail`, {
      headers: getAuthHeaders()
    });
    return handleResponse<AdminCompanyDetail>(res);
  },

  async setAdminUserStatus(
    userId: string,
    payload: AdminUserStatusPayload
  ): Promise<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }> {
    const res = await fetchWithTimeout(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      headers: jsonHeaders(),
      body: JSON.stringify(payload)
    });
    return handleResponse<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }>(res);
  },

  async setAdminUserRole(
    userId: string,
    platformRole: PlatformRole
  ): Promise<{ userId: string; platformRole: PlatformRole }> {
    const res = await fetchWithTimeout(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      headers: jsonHeaders(),
      body: JSON.stringify({ platformRole })
    });
    return handleResponse<{ userId: string; platformRole: PlatformRole }>(res);
  },

  async deleteAdminCompany(companyId: string): Promise<{ deleted: boolean; companyId: string }> {
    const res = await fetchWithTimeout(`/api/admin/companies/${encodeURIComponent(companyId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    return handleResponse<{ deleted: boolean; companyId: string }>(res);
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

  async updateUserProfileWorkspace(_payload: {
    userId: string;
    workspaceId: string;
    workspaceName: string;
    acquisitionSource?: string;
    gclid?: string | null;
    utmCampaign?: string | null;
    utmTerm?: string | null;
  }): Promise<void> {
    // Local offline stub
  }
};
