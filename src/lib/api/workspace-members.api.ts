import type {
  AssignCompanyAccessPayload,
  CompanyAuditLogRecord,
  CompanyMemberAccessRecord,
  DespachoRole,
  EffectiveCompanyRoleResult,
  InviteMemberPayload,
  RecordCompanyAuditPayload,
  WorkspaceMemberRecord
} from '../../shared/types/despacho-rbac.types';
import { getAuthHeaders } from './api-helpers';
import { jsonBody, jsonHeaders, request } from './api-request';

export const workspaceMembersApi = {
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]> {
    return request(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`, { headers: getAuthHeaders() });
  },

  inviteWorkspaceMember(payload: InviteMemberPayload): Promise<WorkspaceMemberRecord> {
    return request(`/api/workspaces/${encodeURIComponent(payload.workspaceId)}/members/invite`, {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ email: payload.email, role: payload.role, companyIds: payload.companyIds })
    });
  },

  updateWorkspaceMemberRole(
    workspaceId: string,
    memberId: string,
    role: DespachoRole
  ): Promise<WorkspaceMemberRecord> {
    return request(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}/role`,
      jsonBody('PATCH', { role }, getAuthHeaders())
    );
  },

  revokeWorkspaceMember(workspaceId: string, memberId: string): Promise<WorkspaceMemberRecord> {
    return request(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}/revoke`,
      { method: 'POST', headers: jsonHeaders() }
    );
  },

  assignCompanyAccess(payload: AssignCompanyAccessPayload): Promise<CompanyMemberAccessRecord[]> {
    return request(
      `/api/workspaces/${encodeURIComponent(payload.workspaceId)}/members/${encodeURIComponent(payload.memberId)}/companies`,
      {
        method: 'PUT', headers: jsonHeaders(),
        body: JSON.stringify({ companyIds: payload.companyIds, roleOverride: payload.roleOverride ?? null })
      }
    );
  },

  acceptPendingInvites(): Promise<{ acceptedCount: number }> {
    return request('/api/workspaces/invites/accept', { method: 'POST', headers: jsonHeaders() });
  },

  getEffectiveCompanyRole(companyId: string): Promise<EffectiveCompanyRoleResult> {
    return request(`/api/companies/${encodeURIComponent(companyId)}/effective-role`, { headers: getAuthHeaders() });
  },

  listCompanyAuditLogs(companyId: string, limit = 50): Promise<CompanyAuditLogRecord[]> {
    return request(
      `/api/companies/${encodeURIComponent(companyId)}/audit-logs?limit=${limit}`,
      { headers: getAuthHeaders() }
    );
  },

  recordCompanyAuditLog(payload: RecordCompanyAuditPayload): Promise<CompanyAuditLogRecord> {
    return request(`/api/companies/${encodeURIComponent(payload.companyId)}/audit-logs`, {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({
        action: payload.action,
        entityType: payload.entityType,
        entityId: payload.entityId ?? null,
        metadata: payload.metadata ?? {}
      })
    });
  }
};
