import type { PlatformRole } from '../shared/admin-types';
import {
  canDeletePlatformTenants,
  canManageBillingAndQuotas,
  canManagePlatformRoles,
  canPublishPlatformBroadcast,
  DEFAULT_SUPERADMIN_EMAILS,
  getSuperAdminEmails as getSharedSuperAdminEmails,
  hasPlatformAdminAccess,
  isSuperAdminEmail as isSharedSuperAdminEmail,
  normalizePlatformRole as normalizeSharedPlatformRole
} from '../shared/superadmin';

export function getClientSuperAdminEnv(): string | undefined {
  return typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_SUPERADMIN_EMAILS === 'string'
    ? import.meta.env.VITE_SUPERADMIN_EMAILS
    : undefined;
}

export function getSuperAdminEmails(): string[] {
  return getSharedSuperAdminEmails(getClientSuperAdminEnv());
}

export function isSuperAdminEmail(email?: string | null): boolean {
  return isSharedSuperAdminEmail(email, getClientSuperAdminEnv());
}

export function normalizePlatformRole(
  rawRole?: string | null,
  isSuperAdminFlag?: boolean | null,
  email?: string | null
): PlatformRole {
  return normalizeSharedPlatformRole(
    rawRole,
    isSuperAdminFlag,
    email,
    getClientSuperAdminEnv()
  );
}

export {
  canDeletePlatformTenants,
  canManageBillingAndQuotas,
  canManagePlatformRoles,
  canPublishPlatformBroadcast,
  DEFAULT_SUPERADMIN_EMAILS,
  hasPlatformAdminAccess
};
