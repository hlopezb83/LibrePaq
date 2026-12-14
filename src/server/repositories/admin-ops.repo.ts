import { db } from '../connection';
import { isSuperAdminEmail, normalizePlatformRole } from '../../shared/superadmin';
import { tableColumns } from './admin-enterprise.helpers';
import { getAdminUsersRepo } from './admin.repo';
export { type SaveBroadcastInput, getActiveBroadcastRepo, saveBroadcastRepo, clearBroadcastRepo } from './admin-broadcast';
import { recordAdminAuditLogRepo } from './admin-audit-log';
export { type RecordAuditLogInput, recordAdminAuditLogRepo, getAdminAuditLogsRepo } from './admin-audit-log';

function isTargetSuperAdmin(userId: string): boolean {
  const trimmed = userId.trim();
  if (trimmed === 'usr_owner_hlopez' || isSuperAdminEmail(trimmed)) return true;

  const ovRow = db
    .query('SELECT platform_role FROM admin_user_overrides WHERE user_id = ?')
    .get(trimmed) as { platform_role: string | null } | null;
  if (normalizePlatformRole(ovRow?.platform_role, false, null) === 'SUPERADMIN') return true;

  const profileCols = tableColumns('user_profiles');
  if (profileCols.size > 0) {
    const selectCols = ['id'];
    if (profileCols.has('platform_role')) selectCols.push('platform_role');
    if (profileCols.has('is_superadmin')) selectCols.push('is_superadmin');
    if (profileCols.has('email')) selectCols.push('email');
    const prof = db.query(`SELECT ${selectCols.join(', ')} FROM user_profiles WHERE id = ?`).get(trimmed) as Record<
      string,
      unknown
    > | null;
    if (prof) {
      const role = normalizePlatformRole(
        prof.platform_role ? String(prof.platform_role) : null,
        Boolean(prof.is_superadmin),
        prof.email ? String(prof.email) : null
      );
      if (role === 'SUPERADMIN') return true;
    }
  }

  const repoUser = getAdminUsersRepo().find((u) => u.id === trimmed);
  if (repoUser && (repoUser.isSuperAdmin || normalizePlatformRole(repoUser.platformRole, repoUser.isSuperAdmin, repoUser.email) === 'SUPERADMIN')) {
    return true;
  }
  return false;
}

export function adminUserExistsRepo(userId: string): boolean {
  const trimmed = userId.trim();
  if (!trimmed) return false;
  if (getAdminUsersRepo().some((u) => u.id === trimmed)) return true;
  if (db.query('SELECT 1 FROM admin_user_overrides WHERE user_id = ?').get(trimmed)) return true;
  if (tableColumns('user_profiles').size > 0 && db.query('SELECT 1 FROM user_profiles WHERE id = ?').get(trimmed)) {
    return true;
  }
  return false;
}

export function setAdminUserStatusRepo(
  userId: string,
  status: 'ACTIVO' | 'SUSPENDIDO',
  actorEmail: string,
  actorUserId?: string | null,
  reason?: string
): { userId: string; status: 'ACTIVO' | 'SUSPENDIDO'; updatedAt: string } {
  if (status === 'SUSPENDIDO' && isTargetSuperAdmin(userId)) {
    throw new Error('No es posible suspender una cuenta SuperAdmin');
  }

  return db.transaction(() => {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO admin_user_overrides (user_id, status, updated_at, updated_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `).run(userId, status, now, actorEmail);

    recordAdminAuditLogRepo({
      actorUserId,
      actorEmail,
      action: 'SET_USER_STATUS',
      targetType: 'user',
      targetId: userId,
      metadata: { status, reason: reason?.trim() || '' }
    });

    return { userId, status, updatedAt: now };
  })();
}

export function deleteAdminCompanyRepo(
  companyId: string,
  actorEmail: string,
  actorUserId?: string | null
): { deleted: boolean; companyId: string; companyName?: string } {
  const existing = db.query('SELECT id, name, rfc FROM companies WHERE id = ?').get(companyId) as {
    id: string; name: string; rfc: string;
  } | null;
  if (!existing) return { deleted: false, companyId };

  return db.transaction(() => {
    // Delete polizas first so poliza_movements.account_id ON DELETE RESTRICT does not block cascading accounts delete
    db.prepare('DELETE FROM polizas WHERE company_id = ?').run(companyId);
    const res = db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);
    if (res.changes > 0) {
      db.prepare(
        "UPDATE platform_alerts SET status = 'resolved', resolved_at = ?, resolved_by = 'system_company_deleted' WHERE target_type = 'company' AND target_id = ? AND status IN ('open', 'acknowledged')"
      ).run(new Date().toISOString(), companyId);
      recordAdminAuditLogRepo({
        actorUserId,
        actorEmail,
        action: 'DELETE_COMPANY',
        targetType: 'company',
        targetId: companyId,
        metadata: { companyName: existing.name, rfc: existing.rfc }
      });
    }
    return { deleted: res.changes > 0, companyId, companyName: existing.name };
  })();
}
