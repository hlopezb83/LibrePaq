import type { Database } from 'bun:sqlite';
import { db } from '../connection';
import { ensureDatabaseSchemaOnce } from '../db-ddl';
import { resolveCallerPlatformRoleRepo } from './admin-enterprise.helpers';
import { canRoleWrite, DESPACHO_ROLE_RANK, type DespachoRole, type EffectiveCompanyRoleResult } from '../../shared/types/despacho-rbac.types';
import { type AccessDbRow, type MemberDbRow } from './workspace-members.helpers';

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

/** Asegura una sola vez por instancia SQLite que el esquema RBAC de despacho esté migrado. */
export function ensureDespachoRbacTables(targetDb: Database = db): void {
  ensureDatabaseSchemaOnce(targetDb);
}

export function assertCompaniesBelongToWorkspaceRepo(workspaceId: string, companyIds: string[]): void {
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

export function isWorkspaceSocioRepo(workspaceId: string, userId?: string | null, userEmail?: string | null): boolean {
  ensureDespachoRbacTables(db);
  if (!userId) return workspaceId === 'ws_demo';
  if (workspaceId === userId || workspaceId === `ws_${userId.slice(0, 8)}`) return true;
  const email = (userEmail || '').trim().toLowerCase();
  const rows = db
    .query<{ id: string; user_id: string | null; email: string; access_scope?: string | null }, [string]>("SELECT id, user_id, email, access_scope FROM workspace_members WHERE workspace_id = ? AND status = 'ACTIVO' AND role = 'SOCIO'")
    .all(workspaceId);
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
    .query<{ role: string }, [string, string, string, string]>("SELECT role FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))")
    .all(uid, uid, email, email);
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
      .query<MemberDbRow, [string, string, string, string]>(
        "SELECT * FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))"
      )
      .all(userId ?? '', userId ?? '', email, email);
    let bestRole: DespachoRole | null = null;
    for (const m of activeMembers) {
      const compOwner = comp.user_id && comp.user_id !== 'demo' ? comp.user_id : null;
      const belongsToWorkspace = !compOwner
        ? m.workspace_id === 'ws_demo'
        : m.workspace_id === compOwner || m.workspace_id === `ws_${compOwner.slice(0, 8)}`;
      const restricted = db.query<AccessDbRow, [string]>('SELECT * FROM company_member_access WHERE member_id = ?').all(m.id);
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
