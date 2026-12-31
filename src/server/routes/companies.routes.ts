import { Hono } from 'hono';
import { resolveActiveActor, resolveRequestActor } from '../auth-actor';
import { createCompanyRecord, deleteCompanyRecord, getCompanies, getCompanyById, updateCompanyPeriodRecord, updateCompanyRecord } from '../db';
import { validateCompanyPayload, validatePeriodPayload } from '../validators';
import { acceptPendingInvitesRepo } from '../repositories/workspace-members.repo';
import { assertRouteCompanyAccess, routeErr } from './route-helpers';
import { registrarRespaldoEmpresas } from './company-backup.routes';
import { assertCanCreateOrRestoreNewCompany } from './company-limits';

export const companiesRoutes = new Hono();

const companyWrite = {
  requireWrite: true,
  blockDemoWrite: true,
  notFoundWhenNoAccess: true
};

companiesRoutes.use('/companies*', async (c, next) => {
  const { denied } = await resolveActiveActor(c);
  if (denied) return denied;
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
    const created = createCompanyRecord({ ...payload, userId: actor.userId }, 'onboarding');
    return c.json(created, 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

companiesRoutes.put('/companies/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const denied = assertRouteCompanyAccess(c, id, { ...companyWrite, minRole: 'CONTADOR' });
    if (denied) return denied;

    const actor = resolveRequestActor(c);
    const payload = validateCompanyPayload(await c.req.json());
    const updated = updateCompanyRecord(id, payload, actor.userId, actor.userEmail);
    if (!updated) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
    return c.json(updated);
  } catch (err) {
    return routeErr(c, err);
  }
});

companiesRoutes.delete('/companies/:id', (c) => {
  const id = c.req.param('id');
  const denied = assertRouteCompanyAccess(c, id, { ...companyWrite, minRole: 'SOCIO' });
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
    const denied = assertRouteCompanyAccess(c, id, { ...companyWrite, minRole: 'CONTADOR' });
    if (denied) return denied;

    const actor = resolveRequestActor(c);
    const { currentYear, currentPeriod } = validatePeriodPayload(await c.req.json());
    const updated = updateCompanyPeriodRecord(id, currentYear, currentPeriod, actor.userId, actor.userEmail);
    if (!updated) return c.json({ error: 'Empresa no encontrada o no autorizada.' }, 404);
    return c.json(updated);
  } catch (err) {
    return routeErr(c, err);
  }
});

registrarRespaldoEmpresas(companiesRoutes);
