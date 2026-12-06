import { Hono } from 'hono';
import {
  isUserSuspended,
  rejectNonStringBodyCompanyId,
  resolveRequestActor,
  resolveRequestActorAsync
} from '../auth-actor';
import {
  companyExistsById,
  createCompanyRecord,
  deleteCompanyRecord,
  exportCompanyBackupBundle,
  getCompanies,
  getCompanyById,
  restoreCompanyBackupBundle,
  updateCompanyPeriodRecord,
  updateCompanyRecord
} from '../db';
import { validateCompanyPayload, validatePeriodPayload } from '../validators';
import { db } from '../connection';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import { acceptPendingInvitesRepo, ensureDespachoRbacTables } from '../repositories/workspace-members.repo';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';
import type { CompanyBackupBundle } from '../../shared/types';
import type { Context } from 'hono';

function assertCanCreateOrRestoreNewCompany(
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
  if (uid || cleanEmail) {
    ensureDespachoRbacTables(db);
    const ownsCompany = uid
      ? Boolean(db.query('SELECT 1 FROM companies WHERE user_id = ? LIMIT 1').get(uid))
      : false;
    if (!ownsCompany) {
      const memberships = db
        .query(
          "SELECT role FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))"
        )
        .all(uid, uid, cleanEmail, cleanEmail) as Array<{ role: string }>;
      if (memberships.length > 0 && memberships.every((m) => m.role === 'CLIENTE_LECTURA')) {
        return c.json(
          { error: 'Tu rol CLIENTE_LECTURA es de solo lectura y no permite crear o restaurar empresas.' },
          403
        );
      }
    }
  }
  return null;
}

export const companiesRoutes = new Hono();

companiesRoutes.use('/companies*', async (c, next) => {
  const actor = await resolveRequestActorAsync(c);
  if (actor.authError) return c.json({ error: actor.authError }, 401);
  if (isUserSuspended(actor.userId, actor.userEmail)) {
    return c.json({ error: 'USER_SUSPENDED: Tu cuenta ha sido suspendida por un administrador.' }, 403);
  }
  return next();
});

companiesRoutes.get('/companies', (c) => {
  const actor = resolveRequestActor(c);
  if (actor.userId && actor.userEmail) {
    try { acceptPendingInvitesRepo(actor.userId, actor.userEmail); } catch { /* ignore */ }
  }
  return c.json(getCompanies(actor.userId, actor.userEmail, actor.userName));
});

companiesRoutes.get('/companies/:id', (c) => {
  const id = c.req.param('id');
  const actor = resolveRequestActor(c);
  const company = getCompanyById(id, actor.userId, actor.userEmail);
  if (!company) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
  return c.json(company);
});

companiesRoutes.post('/companies', async (c) => {
  try {
    const actor = resolveRequestActor(c);
    const blocked = assertCanCreateOrRestoreNewCompany(c, actor);
    if (blocked) return blocked;
    const payload = validateCompanyPayload(await c.req.json());
    const created = createCompanyRecord({ ...payload, userId: actor.userId });
    return c.json(created, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

companiesRoutes.put('/companies/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const denied = assertRouteCompanyAccess(c, id, {
      requireWrite: true,
      minRole: 'CONTADOR',
      blockDemoWrite: true,
      notFoundWhenNoAccess: true
    });
    if (denied) return denied;

    const actor = resolveRequestActor(c);
    const payload = validateCompanyPayload(await c.req.json());
    const updated = updateCompanyRecord(id, payload, actor.userId, actor.userEmail);
    if (!updated) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
    return c.json(updated);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

companiesRoutes.delete('/companies/:id', (c) => {
  const id = c.req.param('id');
  const denied = assertRouteCompanyAccess(c, id, {
    requireWrite: true,
    minRole: 'SOCIO',
    blockDemoWrite: true,
    notFoundWhenNoAccess: true
  });
  if (denied) return denied;

  const actor = resolveRequestActor(c);
  const userCompanies = getCompanies(actor.userId, actor.userEmail);
  if (userCompanies.length <= 1) {
    return c.json({ error: 'Debe existir al menos una empresa activa en el sistema.' }, 400);
  }

  const deleted = deleteCompanyRecord(id, actor.userId, actor.userEmail);
  if (!deleted) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
  return c.json({ deleted: true });
});

companiesRoutes.patch('/companies/:id/period', async (c) => {
  try {
    const id = c.req.param('id');
    const denied = assertRouteCompanyAccess(c, id, {
      requireWrite: true,
      minRole: 'CONTADOR',
      blockDemoWrite: true,
      notFoundWhenNoAccess: true
    });
    if (denied) return denied;

    const actor = resolveRequestActor(c);
    const { currentYear, currentPeriod } = validatePeriodPayload(await c.req.json());
    const updated = updateCompanyPeriodRecord(id, currentYear, currentPeriod, actor.userId, actor.userEmail);
    if (!updated) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
    return c.json(updated);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

companiesRoutes.get('/companies/:id/backup', (c) => {
  try {
    const id = c.req.param('id');
    const denied = assertRouteCompanyAccess(c, id, {
      minRole: 'CONTADOR',
      notFoundWhenNoAccess: true
    });
    if (denied) return denied;
    const actor = resolveRequestActor(c);
    const company = getCompanyById(id, actor.userId, actor.userEmail);
    if (!company) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
    return c.json(exportCompanyBackupBundle(id, actor.userId));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

companiesRoutes.post('/companies/restore', async (c) => {
  try {
    const actor = resolveRequestActor(c);
    const raw = (await c.req.json()) as Record<string, unknown>;
    const nonStr = rejectNonStringBodyCompanyId(c, raw);
    if (nonStr) return nonStr;
    const bundle = raw as unknown as CompanyBackupBundle;
    if (
      typeof bundle?.company?.id !== 'string' ||
      !bundle.company.id.trim() ||
      typeof bundle?.company?.rfc !== 'string' ||
      !bundle.company.rfc.trim()
    ) {
      return c.json({ error: 'Payload de respaldo inválido: company.id y company.rfc son requeridos.' }, 400);
    }
    if (companyExistsById(bundle.company.id)) {
      const denied = assertRouteCompanyAccess(c, bundle.company.id, {
        requireWrite: true,
        minRole: 'SOCIO',
        blockDemoWrite: true
      });
      if (denied) return denied;
    } else {
      const blocked = assertCanCreateOrRestoreNewCompany(c, actor);
      if (blocked) return blocked;
    }
    const restored = restoreCompanyBackupBundle(bundle, actor.userId);
    return c.json(restored, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});
