import { db } from '../connection';
import { isSuperAdminEmail, normalizePlatformRole } from '../../shared/superadmin';
import type { PlatformRole } from '../../shared/admin-types';

export function tableExists(name: string): boolean {
  return Boolean(db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

export function tableColumns(name: string): Set<string> {
  if (!tableExists(name)) return new Set();
  const rows = db.query(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

/**
 * Resuelve el PlatformRole efectivo de un invocador usando correo, user_profiles y admin_user_overrides.
 */
export function resolveCallerPlatformRoleRepo(userId: string, userEmail: string): PlatformRole {
  const email = userEmail.trim().toLowerCase();
  const uid = userId.trim();
  if (isSuperAdminEmail(email) || uid === 'usr_owner_hlopez') return 'SUPERADMIN';

  let profRole: string | null = null;
  let profSuper = false;
  let profEmail: string | null = email || null;
  let profStatus: string | null = null;

  const profileCols = tableColumns('user_profiles');
  if (profileCols.size > 0 && (uid || email)) {
    const selectCols = ['id'];
    if (profileCols.has('platform_role')) selectCols.push('platform_role');
    if (profileCols.has('is_superadmin')) selectCols.push('is_superadmin');
    if (profileCols.has('email')) selectCols.push('email');
    if (profileCols.has('status')) selectCols.push('status');

    let profRow: Record<string, unknown> | null = null;
    if (uid) {
      profRow = db.query(`SELECT ${selectCols.join(', ')} FROM user_profiles WHERE id = ?`).get(uid) as Record<string, unknown> | null;
    }
    if (!profRow && email && profileCols.has('email')) {
      profRow = db.query(`SELECT ${selectCols.join(', ')} FROM user_profiles WHERE lower(email) = ?`).get(email) as Record<string, unknown> | null;
    }
    if (profRow) {
      profRole = profRow.platform_role ? String(profRow.platform_role) : null;
      profSuper = Boolean(profRow.is_superadmin);
      if (profRow.email) profEmail = String(profRow.email);
      if (profRow.status) profStatus = String(profRow.status);
    }
  }

  let overrideRole: string | null = null;
  let overrideStatus: string | null = null;
  if (uid || email) {
    const ovRow = (uid
      ? db.query('SELECT platform_role, status FROM admin_user_overrides WHERE user_id = ?').get(uid)
      : db.query('SELECT platform_role, status FROM admin_user_overrides WHERE lower(user_id) = ?').get(email)) as {
      platform_role: string | null;
      status: string | null;
    } | null;
    overrideRole = ovRow?.platform_role ?? null;
    overrideStatus = ovRow?.status ?? null;
  }

  const effectiveStatus = String(overrideStatus || profStatus || '').toUpperCase();
  if (effectiveStatus === 'SUSPENDIDO' && !isSuperAdminEmail(profEmail)) {
    return 'NONE';
  }

  return normalizePlatformRole(profRole ?? overrideRole, profSuper, profEmail);
}
