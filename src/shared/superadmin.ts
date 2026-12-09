import type { PlatformRole } from './admin-types';

export const DEFAULT_SUPERADMIN_EMAILS = ['hlopezb@gmail.com'] as const;

/**
 * Resuelve la lista canónica de correos SuperAdmin de forma pura usando `envOverride`
 * (inyectado desde `src/lib/` en el cliente) o variables de entorno de servidor.
 */
export function getSuperAdminEmails(envOverride?: string): string[] {
  const envClient = typeof envOverride === 'string' && envOverride.trim() ? envOverride : '';
  const envServer =
    typeof process !== 'undefined' && process.env
      ? process.env.SUPERADMIN_EMAILS || process.env.VITE_SUPERADMIN_EMAILS || ''
      : '';
  const raw = envClient || envServer;
  if (!raw.trim()) return [...DEFAULT_SUPERADMIN_EMAILS];
  const parsed = raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...DEFAULT_SUPERADMIN_EMAILS];
}

export function isSuperAdminEmail(email?: string | null, envOverride?: string): boolean {
  if (!email) return false;
  return getSuperAdminEmails(envOverride).includes(email.trim().toLowerCase());
}

export function normalizePlatformRole(
  rawRole?: string | null,
  isSuperAdminFlag?: boolean | null,
  email?: string | null,
  envOverride?: string
): PlatformRole {
  if (isSuperAdminEmail(email, envOverride)) return 'SUPERADMIN';
  const upper = String(rawRole || '').trim().toUpperCase();
  if (upper === 'SUPERADMIN' || upper === 'SUPPORT_READONLY' || upper === 'BILLING_OPS' || upper === 'NONE') {
    return upper;
  }
  return isSuperAdminFlag ? 'SUPERADMIN' : 'NONE';
}

export function hasPlatformAdminAccess(role?: PlatformRole | null): boolean {
  return role === 'SUPERADMIN' || role === 'SUPPORT_READONLY' || role === 'BILLING_OPS';
}

export function canManagePlatformRoles(role?: PlatformRole | null): boolean {
  return role === 'SUPERADMIN';
}

export function canManageBillingAndQuotas(role?: PlatformRole | null): boolean {
  return role === 'SUPERADMIN' || role === 'BILLING_OPS';
}

export function canDeletePlatformTenants(role?: PlatformRole | null): boolean {
  return role === 'SUPERADMIN';
}

export function canPublishPlatformBroadcast(role?: PlatformRole | null): boolean {
  return role === 'SUPERADMIN';
}
