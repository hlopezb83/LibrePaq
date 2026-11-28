import type { Database } from 'bun:sqlite';
import { db } from '../connection';
import { resolveCallerPlatformRoleRepo } from './admin-enterprise.helpers';
import {
  canRoleWrite, DESPACHO_ROLE_RANK, DESPACHO_ROLES,
  type AssignCompanyAccessPayload, type CompanyAuditLogRecord, type CompanyMemberAccessRecord,
  type DespachoRole, type EffectiveCompanyRoleResult, type InviteMemberPayload,
  type RecordCompanyAuditPayload, type WorkspaceMemberRecord
} from '../../shared/types/despacho-rbac.types';
import {
  DESPACHO_RBAC_DDL, mapAccessRow, mapAuditRow, mapMemberRow,
  type AccessDbRow, type AuditDbRow, type MemberDbRow
} from './workspace-members.helpers';

const VALID_ROLES = new Set<string>(DESPACHO_ROLES);

export function guardSocioSelfChange(
  member: { user_id?: string | null; userId?: string | null; email?: string | null; role?: string | null },
  actor: { userId?: string | null; userEmail?: string | null } | undefined,
  change: 'DEMOTE' | 'REVOKE' | 'RESTRICT'
): string | null {
  if (!actor || String(member.role || '').toUpperCase() !== 'SOCIO') return null;
  const mUid = member.user_id ?? member.userId;
  const email = (actor.userEmail || '').trim().toLowerCase();
  const isSelf = Boolean((mUid && mUid === actor.userId) || (!mUid && email && String(member.email || '').trim().toLowerCase() === email));
  if (!isSelf) return null;
  if (change === 'REVOKE') return 'Un SOCIO no puede revocar su propio acceso al despacho';
  if (change === 'DEMOTE') return 'Un SOCIO no puede degradar su propio rol';
  return 'Un SOCIO no puede restringir su propio acceso a empresas específicas';
}

/** Crea de forma idempotente las tablas y los índices RBAC de despacho en SQLite. */
export function ensureDespachoRbacTables(targetDb: Database = db): void {
  targetDb.exec(DESPACHO_RBAC_DDL);
  const cols = targetDb.query('PRAGMA table_info(workspace_members)').all() as Array<{ name: string }>;
  if (cols.length > 0 && !cols.some((c) => c.name === 'access_scope')) {
    targetDb.exec("ALTER TABLE workspace_members ADD COLUMN access_scope TEXT NOT NULL DEFAULT 'ALL_COMPANIES';");
  }
  targetDb.exec(
    "UPDATE workspace_members SET access_scope = 'RESTRICTED' WHERE access_scope != 'RESTRICTED' AND (role = 'CLIENTE_LECTURA' OR EXISTS (SELECT 1 FROM company_member_access cma WHERE cma.member_id = workspace_members.id));"
  );
}

function assertCompaniesBelongToWorkspaceRepo(workspaceId: string, companyIds: string[]): void {
  if (companyIds.length === 0) return;
  for (const cid of companyIds) {
    const comp = db.query('SELECT id, user_id FROM companies WHERE id = ?').get(cid) as { id: string; user_id: string | null } | null;
    if (!comp) throw new Error('Una o más empresas seleccionadas no existen.');
    const uid = comp.user_id ? comp.user_id.trim() : '';
    const isDemoComp = !uid || uid === 'demo';
    const belongs = isDemoComp
      ? workspaceId === 'ws_demo'
      : uid === workspaceId ||
        `ws_${uid.slice(0, 8)}` === workspaceId ||
        Boolean(db.query("SELECT 1 FROM workspace_members WHERE workspace_id = ? AND status = 'ACTIVO' AND role IN ('SOCIO', 'CONTADOR') AND user_id = ?").get(workspaceId, uid));
    if (!belongs) {
      throw new Error('No tienes autorización sobre una o más empresas seleccionadas en este despacho.');
    }
  }
}

function listAccessByMember(memberIds: string[]): Map<string, AccessDbRow[]> {
  const byMember = new Map<string, AccessDbRow[]>();
  if (memberIds.length === 0) return byMember;
  const placeholders = memberIds.map(() => '?').join(', ');
  const rows = db
    .query(`SELECT * FROM company_member_access WHERE member_id IN (${placeholders}) ORDER BY created_at ASC`)
    .all(...memberIds) as AccessDbRow[];
  for (const r of rows) {
    const list = byMember.get(r.member_id) ?? [];
    list.push(r);
    byMember.set(r.member_id, list);
  }
  return byMember;
}

export function listWorkspaceMembersRepo(workspaceId: string): WorkspaceMemberRecord[] {
  ensureDespachoRbacTables(db);
  const rows = db
    .query('SELECT * FROM workspace_members WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(workspaceId) as MemberDbRow[];
  const accessMap = listAccessByMember(rows.map((r) => r.id));
  return rows.map((r) => mapMemberRow(r, accessMap.get(r.id) ?? []));
}

export function inviteWorkspaceMemberRepo(payload: InviteMemberPayload): WorkspaceMemberRecord {
  ensureDespachoRbacTables(db);
  const wsId = payload.workspaceId.trim();
  const email = payload.email.trim().toLowerCase();
  if (!wsId || !email.includes('@')) throw new Error('workspaceId y correo válido son requeridos.');
  if (!VALID_ROLES.has(payload.role)) throw new Error('Rol de despacho inválido.');

  const now = new Date().toISOString();
  const invitedBy = (payload.invitedBy || 'socio@despacho.local').trim();
  const companyIds = Array.from(new Set((payload.companyIds ?? []).map((c) => c.trim()).filter(Boolean)));
  if (payload.role === 'CLIENTE_LECTURA' && companyIds.length === 0) {
    throw new Error('Debes asignar al menos una empresa explícita al invitar a un usuario CLIENTE_LECTURA.');
  }
  assertCompaniesBelongToWorkspaceRepo(wsId, companyIds);
  const accessScope = companyIds.length > 0 || payload.role === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';

  const memberId = db.transaction(() => {
    const existing = db
      .query('SELECT * FROM workspace_members WHERE workspace_id = ? AND lower(email) = ?')
      .get(wsId, email) as MemberDbRow | null;
    let id = existing?.id ?? `mem_${crypto.randomUUID().slice(0, 12)}`;
    if (existing) {
      if (existing.status !== 'REVOCADO') {
        throw new Error('Este correo ya tiene una membresía o invitación activa en el despacho.');
      }
      db.prepare(
        "UPDATE workspace_members SET role = ?, access_scope = ?, status = 'INVITADO', invited_by = ?, updated_at = ? WHERE id = ?"
      ).run(payload.role, accessScope, invitedBy, now, existing.id);
      id = existing.id;
    } else {
      db.prepare(
        `INSERT INTO workspace_members (id, workspace_id, user_id, email, role, access_scope, status, invited_by, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, 'INVITADO', ?, ?, ?)`
      ).run(id, wsId, email, payload.role, accessScope, invitedBy, now, now);
    }
    db.prepare('DELETE FROM company_member_access WHERE member_id = ?').run(id);
    if (companyIds.length > 0) {
      const ins = db.prepare(
        'INSERT INTO company_member_access (id, company_id, member_id, user_id, role_override, created_at) VALUES (?, ?, ?, ?, NULL, ?)'
      );
      for (const cid of companyIds) {
        ins.run(`cma_${crypto.randomUUID().slice(0, 12)}`, cid, id, existing?.user_id ?? null, now);
      }
    }
    return id;
  })();

  const row = db.query('SELECT * FROM workspace_members WHERE id = ?').get(memberId) as MemberDbRow;
  const access = db.query('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId) as AccessDbRow[];
  return mapMemberRow(row, access);
}

export function updateWorkspaceMemberRoleRepo(
  workspaceId: string,
  memberId: string,
  role: DespachoRole,
  actor?: { userId?: string | null; userEmail?: string | null }
): WorkspaceMemberRecord {
  ensureDespachoRbacTables(db);
  if (!VALID_ROLES.has(role)) throw new Error('Rol de despacho inválido.');
  const existing = db.query('SELECT * FROM workspace_members WHERE id = ? AND workspace_id = ?').get(memberId, workspaceId) as MemberDbRow | null;
  if (!existing) throw new Error('Miembro no encontrado en el despacho.');
  if (role !== 'SOCIO') {
    const selfErr = guardSocioSelfChange(existing, actor, 'DEMOTE');
    if (selfErr) throw new Error(selfErr);
  }

  const access = db.query('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId) as AccessDbRow[];
  if (role === 'CLIENTE_LECTURA' && access.length === 0) {
    throw new Error('Debes asignar al menos una empresa antes de cambiar el rol a CLIENTE_LECTURA.');
  }
  const accessScope = access.length > 0 || role === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';
  const now = new Date().toISOString();
  db.prepare('UPDATE workspace_members SET role = ?, access_scope = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
    .run(role, accessScope, now, memberId, workspaceId);
  const row = db.query('SELECT * FROM workspace_members WHERE id = ?').get(memberId) as MemberDbRow;
  return mapMemberRow(row, access);
}

export function revokeWorkspaceMemberRepo(
  workspaceId: string,
  memberId: string,
  actor?: { userId?: string | null; userEmail?: string | null }
): WorkspaceMemberRecord {
  ensureDespachoRbacTables(db);
  const existing = db.query('SELECT * FROM workspace_members WHERE id = ? AND workspace_id = ?').get(memberId, workspaceId) as MemberDbRow | null;
  if (!existing) throw new Error('Miembro no encontrado en el despacho.');
  const selfErr = guardSocioSelfChange(existing, actor, 'REVOKE');
  if (selfErr) throw new Error(selfErr);
  const now = new Date().toISOString();
  db.prepare("UPDATE workspace_members SET status = 'REVOCADO', updated_at = ? WHERE id = ? AND workspace_id = ?").run(now, memberId, workspaceId);
  const row = db.query('SELECT * FROM workspace_members WHERE id = ?').get(memberId) as MemberDbRow;
  const access = db.query('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId) as AccessDbRow[];
  return mapMemberRow(row, access);
}

export function assignCompanyAccessRepo(
  payload: AssignCompanyAccessPayload,
  actor?: { userId?: string | null; userEmail?: string | null }
): CompanyMemberAccessRecord[] {
  ensureDespachoRbacTables(db);
  const member = db.query('SELECT * FROM workspace_members WHERE id = ? AND workspace_id = ?').get(payload.memberId, payload.workspaceId) as MemberDbRow | null;
  if (!member) throw new Error('Miembro no encontrado en el despacho.');
  if (payload.roleOverride && !VALID_ROLES.has(payload.roleOverride)) throw new Error('Rol override inválido.');

  const now = new Date().toISOString();
  const cids = Array.from(new Set(payload.companyIds.map((c) => c.trim()).filter(Boolean)));
  if (cids.length > 0) {
    const selfErr = guardSocioSelfChange(member, actor, 'RESTRICT');
    if (selfErr) throw new Error(selfErr);
  }
  if (member.role === 'CLIENTE_LECTURA' && cids.length === 0) {
    throw new Error('Un usuario CLIENTE_LECTURA requiere al menos una empresa asignada.');
  }
  assertCompaniesBelongToWorkspaceRepo(payload.workspaceId, cids);
  const accessScope = cids.length > 0 || member.role === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';
  const roleOverride = member.role === 'CLIENTE_LECTURA' ? null : (payload.roleOverride ?? null);

  db.transaction(() => {
    db.prepare('DELETE FROM company_member_access WHERE member_id = ?').run(member.id);
    const ins = db.prepare('INSERT INTO company_member_access (id, company_id, member_id, user_id, role_override, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const cid of cids) {
      ins.run(`cma_${crypto.randomUUID().slice(0, 12)}`, cid, member.id, member.user_id ?? null, roleOverride, now);
    }
    db.prepare('UPDATE workspace_members SET access_scope = ?, updated_at = ? WHERE id = ?').run(accessScope, now, member.id);
  })();

  const rows = db.query('SELECT * FROM company_member_access WHERE member_id = ? ORDER BY created_at ASC').all(member.id) as AccessDbRow[];
  return rows.map(mapAccessRow);
}

export function acceptPendingInvitesRepo(userId: string, email: string): { acceptedCount: number } {
  ensureDespachoRbacTables(db);
  const cleanEmail = email.trim().toLowerCase();
  if (!userId || !cleanEmail) return { acceptedCount: 0 };
  const now = new Date().toISOString();
  const pending = db
    .query("SELECT id FROM workspace_members WHERE lower(email) = ? AND status = 'INVITADO'")
    .all(cleanEmail) as Array<{ id: string }>;
  if (pending.length === 0) return { acceptedCount: 0 };
  db.transaction(() => {
    for (const row of pending) {
      db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO', updated_at = ? WHERE id = ?").run(userId, now, row.id);
      db.prepare('UPDATE company_member_access SET user_id = ? WHERE member_id = ?').run(userId, row.id);
    }
  })();
  return { acceptedCount: pending.length };
}

export function recordCompanyAuditLogRepo(payload: RecordCompanyAuditPayload): CompanyAuditLogRecord {
  ensureDespachoRbacTables(db);
  const id = `aud_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO company_audit_logs (id, company_id, actor_user_id, actor_email, action, entity_type, entity_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, payload.companyId, payload.actorUserId ?? null, (payload.actorEmail || 'sistema@librepaq.local').trim(),
    payload.action.trim(), payload.entityType.trim(), payload.entityId ?? null, JSON.stringify(payload.metadata ?? {}), now
  );
  const row = db.query('SELECT * FROM company_audit_logs WHERE id = ?').get(id) as AuditDbRow;
  return mapAuditRow(row);
}

export function listCompanyAuditLogsRepo(companyId: string, limit = 50): CompanyAuditLogRecord[] {
  ensureDespachoRbacTables(db);
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 50)));
  const rows = db
    .query('SELECT * FROM company_audit_logs WHERE company_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(companyId, safeLimit) as AuditDbRow[];
  return rows.map(mapAuditRow);
}

export function isWorkspaceSocioRepo(workspaceId: string, userId?: string | null, userEmail?: string | null): boolean {
  ensureDespachoRbacTables(db);
  if (!userId) return workspaceId === 'ws_demo';
  if (workspaceId === userId || workspaceId === `ws_${userId.slice(0, 8)}`) return true;
  const email = (userEmail || '').trim().toLowerCase();
  const rows = db
    .query("SELECT id, user_id, email, access_scope FROM workspace_members WHERE workspace_id = ? AND status = 'ACTIVO' AND role = 'SOCIO'")
    .all(workspaceId) as Array<{ id: string; user_id: string | null; email: string; access_scope?: string | null }>;
  return rows.some(
    (r) =>
      (r.access_scope ?? 'ALL_COMPANIES') === 'ALL_COMPANIES' &&
      (r.user_id === userId || (!r.user_id && email !== '' && r.email.toLowerCase() === email))
  );
}

export function hasOnlyReadOnlyMembershipsRepo(userId?: string | null, userEmail?: string | null): boolean {
  const uid = (userId || '').trim();
  const email = (userEmail || '').trim().toLowerCase();
  if (!uid && !email) return false;
  const rows = db
    .query("SELECT role FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))")
    .all(uid, uid, email, email) as Array<{ role: string }>;
  return rows.length > 0 && rows.every((r) => r.role === 'CLIENTE_LECTURA');
}

export function getEffectiveCompanyRoleRepo(
  companyId: string,
  userId?: string | null,
  userEmail?: string | null
): EffectiveCompanyRoleResult {
  ensureDespachoRbacTables(db);
  const comp = db.query('SELECT id, user_id FROM companies WHERE id = ?').get(companyId) as { id: string; user_id: string | null } | null;
  if (!comp) return { companyId, role: null, canWrite: false, isReadOnlyClient: false };
  if (userId && comp.user_id === userId) {
    return { companyId, role: 'OWNER', canWrite: true, isReadOnlyClient: false };
  }

  const email = (userEmail || '').trim().toLowerCase();
  if (userId || email) {
    const activeMembers = db
      .query(
        "SELECT * FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))"
      )
      .all(userId ?? '', userId ?? '', email, email) as MemberDbRow[];
    let bestRole: DespachoRole | null = null;
    for (const m of activeMembers) {
      const compOwner = comp.user_id && comp.user_id !== 'demo' ? comp.user_id : null;
      const belongsToWorkspace = !compOwner
        ? m.workspace_id === 'ws_demo'
        : m.workspace_id === compOwner || m.workspace_id === `ws_${compOwner.slice(0, 8)}`;
      const restricted = db.query('SELECT * FROM company_member_access WHERE member_id = ?').all(m.id) as AccessDbRow[];
      let candidate: DespachoRole | null = null;
      if (restricted.length > 0) {
        const hit = restricted.find((r) => r.company_id === companyId);
        if (hit && belongsToWorkspace) {
          candidate = m.role === 'CLIENTE_LECTURA' ? 'CLIENTE_LECTURA' : (hit.role_override ?? m.role);
        }
      } else if (
        belongsToWorkspace &&
        (m.access_scope ?? 'ALL_COMPANIES') === 'ALL_COMPANIES' &&
        m.role !== 'CLIENTE_LECTURA'
      ) {
        candidate = m.role;
      }
      if (candidate && (!bestRole || DESPACHO_ROLE_RANK[candidate] > DESPACHO_ROLE_RANK[bestRole])) {
        bestRole = candidate;
      }
    }
    if (bestRole) {
      return { companyId, role: bestRole, canWrite: canRoleWrite(bestRole), isReadOnlyClient: bestRole === 'CLIENTE_LECTURA' };
    }
  }

  if (!comp.user_id || comp.user_id === 'demo') {
    const isSupportReadonly = resolveCallerPlatformRoleRepo(userId ?? '', userEmail ?? '') === 'SUPPORT_READONLY';
    if (isSupportReadonly || hasOnlyReadOnlyMembershipsRepo(userId, userEmail)) {
      return { companyId, role: 'CLIENTE_LECTURA', canWrite: false, isReadOnlyClient: true };
    }
    return { companyId, role: 'OWNER', canWrite: true, isReadOnlyClient: false };
  }
  return { companyId, role: null, canWrite: false, isReadOnlyClient: false };
}
