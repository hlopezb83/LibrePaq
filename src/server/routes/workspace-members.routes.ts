import { Hono, type Context } from 'hono';
import { isUserSuspended, resolveRequestActor, resolveRequestActorAsync } from '../auth-actor';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import {
  acceptPendingInvitesRepo,
  assignCompanyAccessRepo,
  getEffectiveCompanyRoleRepo,
  inviteWorkspaceMemberRepo,
  isWorkspaceSocioRepo,
  listCompanyAuditLogsRepo,
  listWorkspaceMembersRepo,
  recordCompanyAuditLogRepo,
  revokeWorkspaceMemberRepo,
  updateWorkspaceMemberRoleRepo
} from '../repositories/workspace-members.repo';
import { errorStatus } from './route-helpers';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';

export const workspaceMembersRoutes = new Hono();

workspaceMembersRoutes.use('*', async (c, next) => {
  const actor = await resolveRequestActorAsync(c);
  if (actor.authError) return c.json({ error: actor.authError }, 401);
  if (isUserSuspended(actor.userId, actor.userEmail)) {
    return c.json({ error: 'USER_SUSPENDED: Tu cuenta ha sido suspendida por un administrador.' }, 403);
  }
  const isMutation =
    c.req.method === 'POST' ||
    c.req.method === 'PUT' ||
    c.req.method === 'PATCH' ||
    c.req.method === 'DELETE';
  if (
    isMutation &&
    resolveCallerPlatformRoleRepo(actor.userId || '', actor.userEmail || '') === 'SUPPORT_READONLY'
  ) {
    return c.json(
      { error: 'Tu rol SUPPORT_READONLY es de solo lectura y no permite modificar membresías ni bitácora.' },
      403
    );
  }
  return next();
});

const readActor = (c: Context) => {
  const actor = resolveRequestActor(c);
  return { userId: actor.userId, userEmail: actor.userEmail };
};

workspaceMembersRoutes.get('/workspaces/:workspaceId/members', (c) => {
  const workspaceId = c.req.param('workspaceId');
  const { userId, userEmail } = readActor(c);
  const platformRole = resolveCallerPlatformRoleRepo(userId || '', userEmail || '');
  const isPrivilegedViewer =
    platformRole === 'SUPERADMIN' ||
    platformRole === 'SUPPORT_READONLY' ||
    isWorkspaceSocioRepo(workspaceId, userId, userEmail);
  const members = listWorkspaceMembersRepo(workspaceId);
  if (isPrivilegedViewer) return c.json(members);

  const emailLower = (userEmail || '').trim().toLowerCase();
  const ownMembers = members.filter(
    (m) =>
      m.status === 'ACTIVO' &&
      ((userId && m.userId === userId) ||
        (!m.userId && emailLower !== '' && m.email.trim().toLowerCase() === emailLower))
  );
  if (ownMembers.length === 0) return c.json({ error: 'No perteneces a este despacho' }, 403);
  return c.json(ownMembers);
});

workspaceMembersRoutes.post('/workspaces/:workspaceId/members/invite', async (c) => {
  try {
    const workspaceId = c.req.param('workspaceId');
    const { userId, userEmail } = readActor(c);
    if (!isWorkspaceSocioRepo(workspaceId, userId, userEmail)) return c.json({ error: 'Solo un SOCIO o dueño puede invitar' }, 403);
    const body = (await c.req.json()) as { email: string; role: DespachoRole; companyIds?: string[] };
    const created = inviteWorkspaceMemberRepo({
      workspaceId,
      email: body.email,
      role: body.role,
      invitedBy: userEmail || userId || 'socio@despacho.local',
      companyIds: body.companyIds
    });
    return c.json(created, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

workspaceMembersRoutes.patch('/workspaces/:workspaceId/members/:memberId/role', async (c) => {
  try {
    const { workspaceId, memberId } = c.req.param();
    const { userId, userEmail } = readActor(c);
    if (!isWorkspaceSocioRepo(workspaceId, userId, userEmail)) return c.json({ error: 'Solo un SOCIO o dueño puede cambiar roles' }, 403);
    const body = (await c.req.json()) as { role: DespachoRole };
    return c.json(updateWorkspaceMemberRoleRepo(workspaceId, memberId, body.role, { userId, userEmail }));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

workspaceMembersRoutes.post('/workspaces/:workspaceId/members/:memberId/revoke', (c) => {
  try {
    const { workspaceId, memberId } = c.req.param();
    const { userId, userEmail } = readActor(c);
    if (!isWorkspaceSocioRepo(workspaceId, userId, userEmail)) return c.json({ error: 'Solo un SOCIO o dueño puede revocar' }, 403);
    return c.json(revokeWorkspaceMemberRepo(workspaceId, memberId, { userId, userEmail }));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

workspaceMembersRoutes.put('/workspaces/:workspaceId/members/:memberId/companies', async (c) => {
  try {
    const { workspaceId, memberId } = c.req.param();
    const { userId, userEmail } = readActor(c);
    if (!isWorkspaceSocioRepo(workspaceId, userId, userEmail)) return c.json({ error: 'Solo un SOCIO o dueño puede asignar empresas' }, 403);
    const body = (await c.req.json()) as { companyIds: string[]; roleOverride?: DespachoRole | null };
    return c.json(
      assignCompanyAccessRepo(
        { workspaceId, memberId, companyIds: body.companyIds ?? [], roleOverride: body.roleOverride ?? null },
        { userId, userEmail }
      )
    );
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

workspaceMembersRoutes.post('/workspaces/invites/accept', (c) => {
  const { userId, userEmail } = readActor(c);
  if (!userId || !userEmail) return c.json({ acceptedCount: 0 });
  return c.json(acceptPendingInvitesRepo(userId, userEmail));
});

workspaceMembersRoutes.get('/companies/:companyId/effective-role', (c) => {
  const { userId, userEmail } = readActor(c);
  return c.json(getEffectiveCompanyRoleRepo(c.req.param('companyId'), userId, userEmail));
});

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
