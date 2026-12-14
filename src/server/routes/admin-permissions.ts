import { type Context } from 'hono';
import type { PlatformRole } from '../../shared/admin-types';
import { type AdminEnv } from './admin.schemas';

export function denyIfForbidden(c: Context<AdminEnv>, allow: (role: PlatformRole) => boolean, action: string) {
  const role = c.get('callerRole') ?? 'NONE';
  if (!allow(role)) {
    return c.json({ error: `FORBIDDEN: Tu rol (${role}) no tiene permiso para ejecutar ${action}` }, 403);
  }
  return null;
}
