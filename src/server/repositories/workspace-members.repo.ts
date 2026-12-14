import { db } from '../connection';
import { DESPACHO_ROLES, type AssignCompanyAccessPayload, type CompanyMemberAccessRecord, type DespachoRole, type InviteMemberPayload, type WorkspaceMemberRecord } from '../../shared/types/despacho-rbac.types';
import { mapAccessRow, mapMemberRow, type AccessDbRow, type MemberDbRow } from './workspace-members.helpers';
import { guardSocioSelfChange, ensureDespachoRbacTables, assertCompaniesBelongToWorkspaceRepo } from './workspace-permissions';
export { guardSocioSelfChange, ensureDespachoRbacTables, isWorkspaceSocioRepo, hasOnlyReadOnlyMembershipsRepo, getEffectiveCompanyRoleRepo } from './workspace-permissions';
export { recordCompanyAuditLogRepo, listCompanyAuditLogsRepo } from './workspace-audit-log';

const VALID_ROLES = new Set<string>(DESPACHO_ROLES);

function listAccessByMember(memberIds: string[]): Map<string, AccessDbRow[]> {
  const byMember = new Map<string, AccessDbRow[]>();
  if (memberIds.length === 0) return byMember;
  const placeholders = memberIds.map(() => '?').join(', ');
  const rows = db
    .query<AccessDbRow, string[]>(`SELECT * FROM company_member_access WHERE member_id IN (${placeholders}) ORDER BY created_at ASC`)
    .all(...memberIds);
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
    .query<MemberDbRow, [string]>('SELECT * FROM workspace_members WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(workspaceId);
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
  const access = db.query<AccessDbRow, [string]>('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId);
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

  const access = db.query<AccessDbRow, [string]>('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId);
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
  const access = db.query<AccessDbRow, [string]>('SELECT * FROM company_member_access WHERE member_id = ?').all(memberId);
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

  const rows = db.query<AccessDbRow, [string]>('SELECT * FROM company_member_access WHERE member_id = ? ORDER BY created_at ASC').all(member.id);
  return rows.map(mapAccessRow);
}

export function acceptPendingInvitesRepo(userId: string, email: string): { acceptedCount: number } {
  ensureDespachoRbacTables(db);
  const cleanEmail = email.trim().toLowerCase();
  if (!userId || !cleanEmail) return { acceptedCount: 0 };
  const now = new Date().toISOString();
  const pending = db
    .query<{ id: string }, [string]>("SELECT id FROM workspace_members WHERE lower(email) = ? AND status = 'INVITADO'")
    .all(cleanEmail);
  if (pending.length === 0) return { acceptedCount: 0 };
  db.transaction(() => {
    for (const row of pending) {
      db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO', updated_at = ? WHERE id = ?").run(userId, now, row.id);
      db.prepare('UPDATE company_member_access SET user_id = ? WHERE member_id = ?').run(userId, row.id);
    }
  })();
  return { acceptedCount: pending.length };
}
