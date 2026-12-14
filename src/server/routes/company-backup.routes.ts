import { Hono } from 'hono';
import { rejectNonStringBodyCompanyId, resolveRequestActor } from '../auth-actor';
import { companyExistsById, exportCompanyBackupBundle, getCompanyById, restoreCompanyBackupBundle } from '../db';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';
import { parseCompanyBackup } from '../../shared/backup-input';
import { isJsonRecord } from '../../shared/json-record';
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
      const raw: unknown = await c.req.json();
      if (!isJsonRecord(raw)) return c.json({ error: 'Payload de respaldo inválido.' }, 400);
      const nonStr = rejectNonStringBodyCompanyId(c, raw);
      if (nonStr) return nonStr;
      const companyId = isJsonRecord(raw.company) && typeof raw.company.id === 'string' ? raw.company.id.trim() : '';
      if (companyId && companyExistsById(companyId)) {
        const denied = assertRouteCompanyAccess(c, companyId, {
          requireWrite: true,
          minRole: 'SOCIO',
          blockDemoWrite: true
        });
        if (denied) return denied;
      } else {
        const blocked = assertCanCreateOrRestoreNewCompany(c, actor);
        if (blocked) return blocked;
      }
      const bundle = parseCompanyBackup(raw);
      if (!bundle) return c.json({ error: 'El respaldo no tiene una estructura contable válida.' }, 400);
      const restored = restoreCompanyBackupBundle(bundle, actor.userId);
      return c.json(restored, 201);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });
}
