import { Hono } from 'hono';
import { getEffectiveCompanyRoleRepo, listCompanyAuditLogsRepo, recordCompanyAuditLogRepo } from '../repositories/workspace-members.repo';
import { errorStatus } from './route-helpers';
import { readActor } from './workspace-actor';

const EMAIL_RE = /([a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]*)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

export function maskEmailValue(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const dotIdx = domain.indexOf('.');
  const maskedDomain = dotIdx > 0 ? `${domain[0]}***${domain.slice(dotIdx)}` : '***';
  return `${local[0]}***@${maskedDomain}`;
}

export function maskEmailsInMetadata(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(EMAIL_RE, (match) => maskEmailValue(match));
  }
  if (Array.isArray(value)) {
    return value.map(maskEmailsInMetadata);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string' && /email|correo/i.test(k) && v.includes('@')) {
        out[k] = maskEmailValue(v);
      } else {
        out[k] = maskEmailsInMetadata(v);
      }
    }
    return out;
  }
  return value;
}

export function registrarBitacoraEmpresas(workspaceMembersRoutes: Hono) {
  workspaceMembersRoutes.get('/companies/:companyId/audit-logs', (c) => {
    const companyId = c.req.param('companyId');
    const { userId, userEmail } = readActor(c);
    const eff = getEffectiveCompanyRoleRepo(companyId, userId, userEmail);
    if (!eff.role) return c.json({ error: 'Sin autorización para consultar bitácora de esta empresa' }, 403);
    const logs = listCompanyAuditLogsRepo(companyId, Number(c.req.query('limit') || 50));
    if (eff.isReadOnlyClient) {
      return c.json(
        logs.map((log) => ({
          ...log,
          actorEmail: maskEmailValue(log.actorEmail),
          metadata: maskEmailsInMetadata(log.metadata) as Record<string, unknown>
        }))
      );
    }
    return c.json(logs);
  });

  workspaceMembersRoutes.post('/companies/:companyId/audit-logs', async (c) => {
    try {
      const companyId = c.req.param('companyId');
      const { userId, userEmail } = readActor(c);
      const eff = getEffectiveCompanyRoleRepo(companyId, userId, userEmail);
      if (!eff.role) return c.json({ error: 'Sin autorización sobre esta empresa' }, 403);
      if (!eff.canWrite) return c.json({ error: 'Rol CLIENTE_LECTURA: escritura bloqueada en bitácora' }, 403);
      const body = (await c.req.json()) as { action: string; entityType: string; entityId?: string | null; metadata?: Record<string, unknown> };
      return c.json(
        recordCompanyAuditLogRepo({
          companyId,
          action: body.action,
          entityType: body.entityType,
          entityId: body.entityId ?? null,
          metadata: body.metadata,
          actorUserId: userId,
          actorEmail: userEmail || userId || 'usuario@despacho.local'
        }),
        201
      );
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });
}
