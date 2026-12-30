import { Hono } from 'hono';
import { canManageBillingAndQuotas, canManagePlatformRoles } from '../../shared/superadmin';
import {
  getAdminCompaniesPaginatedRepo,
  getAdminUsersPaginatedRepo,
  getAdminAuditLogsPaginatedRepo
} from '../repositories/admin-directory.repo';
import {
  setAdminUserRoleRepo,
  getWorkspaceQuotaRepo,
  upsertWorkspaceQuotaRepo
} from '../repositories/admin-governance.repo';
import {
  getAdminPlatformAlertsRepo,
  runAdminHealthScanRepo,
  updateAdminPlatformAlertStatusRepo
} from '../repositories/admin-alerts.repo';
import { type AdminEnv, alertQuerySchema, alertStatusSchema, auditLogsPageQuerySchema, companiesPageQuerySchema, getActorContext, parseJsonBody, parseQuery, userRoleSchema, usersPageQuerySchema, workspaceQuotaSchema } from './admin.schemas';
import { denyIfForbidden } from './admin-permissions';

export function registrarAdministracionDespachos(adminRoutes: Hono<AdminEnv>) {
  adminRoutes.get('/admin/companies/paginated', (c) => {
    const parsed = parseQuery(c, companiesPageQuerySchema);
    return 'error' in parsed ? c.json({ error: parsed.error }, 400) : c.json(getAdminCompaniesPaginatedRepo(parsed.data));
  });

  adminRoutes.get('/admin/users/paginated', (c) => {
    const parsed = parseQuery(c, usersPageQuerySchema);
    return 'error' in parsed ? c.json({ error: parsed.error }, 400) : c.json(getAdminUsersPaginatedRepo(parsed.data));
  });

  adminRoutes.get('/admin/audit-logs/paginated', (c) => {
    const parsed = parseQuery(c, auditLogsPageQuerySchema);
    return 'error' in parsed ? c.json({ error: parsed.error }, 400) : c.json(getAdminAuditLogsPaginatedRepo(parsed.data));
  });

  adminRoutes.patch('/admin/users/:id/role', async (c) => {
    const denied = denyIfForbidden(c, canManagePlatformRoles, 'SET_USER_ROLE');
    if (denied) return denied;
    const parsed = await parseJsonBody(c, userRoleSchema);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    const { actorEmail, actorUserId } = getActorContext(c);
    try {
      return c.json(setAdminUserRoleRepo(c.req.param('id'), parsed.data.platformRole, actorEmail, actorUserId));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error actualizando rol de usuario.';
      const status = message.includes('SuperAdmin') ? 403 : message.includes('no encontrado') ? 404 : 400;
      return c.json({ error: message }, status);
    }
  });

  adminRoutes.get('/admin/workspaces/:workspaceId/quota', (c) => c.json(getWorkspaceQuotaRepo(c.req.param('workspaceId'))));

  adminRoutes.put('/admin/workspaces/:workspaceId/quota', async (c) => {
    const denied = denyIfForbidden(c, canManageBillingAndQuotas, 'UPSERT_WORKSPACE_QUOTA');
    if (denied) return denied;
    const parsed = await parseJsonBody(c, workspaceQuotaSchema);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    const { actorEmail, actorUserId } = getActorContext(c);
    return c.json(upsertWorkspaceQuotaRepo(c.req.param('workspaceId'), parsed.data, actorEmail, actorUserId));
  });

  adminRoutes.get('/admin/alerts', (c) => {
    const parsed = parseQuery(c, alertQuerySchema);
    return 'error' in parsed ? c.json({ error: parsed.error }, 400) : c.json(getAdminPlatformAlertsRepo(parsed.data.status));
  });

  adminRoutes.post('/admin/alerts/scan', (c) => {
    if (c.get('callerRole') === 'SUPPORT_READONLY') {
      return c.json({ error: 'FORBIDDEN: SUPPORT_READONLY no tiene permiso para ejecutar escaneos de alertas.' }, 403);
    }
    const { actorEmail, actorUserId } = getActorContext(c);
    return c.json(runAdminHealthScanRepo(actorEmail, actorUserId));
  });

  adminRoutes.patch('/admin/alerts/:id/status', async (c) => {
    if (c.get('callerRole') === 'SUPPORT_READONLY') {
      return c.json({ error: 'FORBIDDEN: SUPPORT_READONLY no tiene permiso para modificar alertas.' }, 403);
    }
    const parsed = await parseJsonBody(c, alertStatusSchema);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    const { actorEmail, actorUserId } = getActorContext(c);
    try {
      return c.json(updateAdminPlatformAlertStatusRepo(c.req.param('id'), parsed.data.status, actorEmail, actorUserId));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error actualizando alerta.';
      return c.json({ error: message }, message.includes('no encontrada') ? 404 : 400);
    }
  });
}
