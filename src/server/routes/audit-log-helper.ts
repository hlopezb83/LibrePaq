import type { Context } from 'hono';
import { resolveRequestActor } from '../auth-actor';
import { recordCompanyAuditLogRepo } from '../repositories/workspace-members.repo';

/**
 * Registra un evento en la Bitácora Contable de la empresa sin interrumpir
 * la operación contable principal ante cualquier error auxiliar.
 */
export function tryRecordCompanyAuditLog(
  c: Context,
  companyId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata?: Record<string, unknown>
): void {
  try {
    const actor = resolveRequestActor(c);
    recordCompanyAuditLogRepo({
      companyId,
      actorUserId: actor.userId ?? undefined,
      actorEmail: actor.userEmail ?? undefined,
      action,
      entityType,
      entityId,
      metadata
    });
  } catch {
    // No bloquear operaciones contables por fallas auxiliares de bitácora
  }
}
