import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import { hasReadOnlyClientOnlyMembershipRepo } from '../repositories/entity-ownership.repo';
import type { Context } from 'hono';

export function assertCanCreateOrRestoreNewCompany(
  c: Context,
  actor: { userId: string | null; userEmail: string | null }
) {
  const uid = (actor.userId ?? '').trim();
  const cleanEmail = (actor.userEmail ?? '').trim().toLowerCase();
  if (resolveCallerPlatformRoleRepo(uid, cleanEmail) === 'SUPPORT_READONLY') {
    return c.json(
      { error: 'Soporte de solo lectura no puede crear o restaurar empresas.' },
      403
    );
  }
  if (hasReadOnlyClientOnlyMembershipRepo(uid, cleanEmail)) {
    return c.json(
      { error: 'Tu rol CLIENTE_LECTURA es de solo lectura y no permite crear o restaurar empresas.' },
      403
    );
  }
  return null;
}
