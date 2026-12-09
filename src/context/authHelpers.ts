import type { User } from '@supabase/supabase-js';
import { fetchCloudUserAccessRow, isCloudAuthClientAvailable } from '../lib/cloud-auth';
import {
  getSuperAdminEmails,
  isSuperAdminEmail,
  normalizePlatformRole
} from '../shared/superadmin';
import type { PlatformRole } from '../shared/admin-types';

export const SUPERADMIN_EMAILS = getSuperAdminEmails();
export const GUEST_DEMO_KEY = 'librepaq_guest_demo_active';

export const GUEST_DEMO_USER: User = {
  id: 'usr_guest_demo',
  app_metadata: { provider: 'guest_demo' },
  user_metadata: {
    full_name: 'Demostración en Vivo',
    workspace_name: 'Despacho Contable (Demo)',
    workspace_id: 'ws_demo',
    is_guest: true
  },
  aud: 'authenticated',
  role: 'authenticated',
  email: 'demo@librepaq.com',
  created_at: new Date().toISOString()
};

export function checkIsSuperAdmin(user: User | null): boolean {
  if (!user || user.user_metadata?.is_guest) return false;
  if (isSuperAdminEmail(user.email)) return true;
  return user.app_metadata?.role === 'superadmin';
}

export interface UserAccessCheck {
  suspended: boolean;
  platformRole: PlatformRole;
}

export function resolveFallbackPlatformRole(sessionUser: User): PlatformRole {
  return normalizePlatformRole(
    String(sessionUser.app_metadata?.platform_role || ''),
    sessionUser.app_metadata?.role === 'superadmin',
    sessionUser.email
  );
}

export async function fetchUserAccessCheck(sessionUser: User): Promise<UserAccessCheck> {
  const fallbackRole = resolveFallbackPlatformRole(sessionUser);
  if (sessionUser.user_metadata?.is_guest) return { suspended: false, platformRole: 'NONE' };
  if (!isCloudAuthClientAvailable()) {
    return { suspended: false, platformRole: fallbackRole };
  }

  try {
    const row = await fetchCloudUserAccessRow(sessionUser.id);
    if (!row) return { suspended: false, platformRole: fallbackRole };
    const role = normalizePlatformRole(
      row.platform_role ? String(row.platform_role) : null,
      Boolean(row.is_superadmin) || sessionUser.app_metadata?.role === 'superadmin',
      sessionUser.email
    );
    return {
      suspended: role !== 'SUPERADMIN' && String(row.status ?? '').toUpperCase() === 'SUSPENDIDO',
      platformRole: role
    };
  } catch {
    return { suspended: false, platformRole: fallbackRole };
  }
}
