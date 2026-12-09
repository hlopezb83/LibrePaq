import type {
  CompanyAuditLogRecord,
  CompanyMemberAccessRecord,
  DespachoRole,
  WorkspaceMemberRecord
} from '../../shared/types/despacho-rbac.types';

export interface MemberDbRow {
  id: string;
  workspace_id: string;
  user_id: string | null;
  email: string;
  role: DespachoRole;
  access_scope?: 'ALL_COMPANIES' | 'RESTRICTED' | null;
  status: 'ACTIVO' | 'INVITADO' | 'REVOCADO';
  invited_by: string;
  created_at: string;
  updated_at: string;
}

export interface AccessDbRow {
  id: string;
  company_id: string;
  member_id: string;
  user_id: string | null;
  role_override: DespachoRole | null;
  created_at: string;
}

export interface AuditDbRow {
  id: string;
  company_id: string;
  actor_user_id: string | null;
  actor_email: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata_json: string;
  created_at: string;
}

export function mapAccessRow(row: AccessDbRow): CompanyMemberAccessRecord {
  return {
    id: row.id,
    companyId: row.company_id,
    memberId: row.member_id,
    userId: row.user_id ?? null,
    roleOverride: row.role_override ?? null,
    createdAt: row.created_at
  };
}

export function mapMemberRow(row: MemberDbRow, access: AccessDbRow[] = []): WorkspaceMemberRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id ?? null,
    email: row.email,
    role: row.role,
    status: row.status,
    invitedBy: row.invited_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    companyAccess: access.map(mapAccessRow)
  };
}

export function mapAuditRow(row: AuditDbRow): CompanyAuditLogRecord {
  let metadata: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.metadata_json || '{}');
    if (parsed && typeof parsed === 'object') metadata = parsed as Record<string, unknown>;
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    companyId: row.company_id,
    actorUserId: row.actor_user_id ?? null,
    actorEmail: row.actor_email,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id ?? null,
    metadata,
    createdAt: row.created_at
  };
}
