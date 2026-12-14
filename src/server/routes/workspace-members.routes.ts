import { Hono } from 'hono';
import { isUserSuspended, resolveRequestActorAsync } from '../auth-actor';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import { acceptPendingInvitesRepo, assignCompanyAccessRepo, getEffectiveCompanyRoleRepo, inviteWorkspaceMemberRepo, isWorkspaceSocioRepo, listWorkspaceMembersRepo, revokeWorkspaceMemberRepo, updateWorkspaceMemberRoleRepo } from '../repositories/workspace-members.repo';
import { errorStatus } from './route-helpers';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { registrarBitacoraEmpresas } from './workspace-audit.routes';
import { readActor } from './workspace-actor';
export { maskEmailValue, maskEmailsInMetadata } from './workspace-audit.routes';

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

registrarBitacoraEmpresas(workspaceMembersRoutes);
