import { Hono } from 'hono';
import { rejectNonStringBodyCompanyId, resolveRequestActor } from '../auth-actor';
import { companyExistsById, exportCompanyBackupBundle, getCompanyById, restoreCompanyBackupBundle } from '../db';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';
import type { CompanyBackupBundle } from '../../shared/types';
import { assertCanCreateOrRestoreNewCompany } from './company-limits';

export function registrarRespaldoEmpresas(companiesRoutes: Hono) {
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
}
