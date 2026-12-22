import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { manageTeam } from '../repositories/fiscal-team.repo';
import { runDossierCommand } from '../repositories/fiscal-dossier.repo';
import { resolveRequestActor } from '../auth-actor';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-company-schema';
import { resolveBodyCompany, routeErr } from './fiscal-context';
import { maxPdfBytes } from '../../shared/fiscal-dossier';

export const dossierRoutes = new Hono();

dossierRoutes.on('POST',['/fiscal-dossier','/fiscal-dossier-team'], bodyLimit({ maxSize: maxPdfBytes * 4 / 3 + 65536 }), async c => {
  try {
    c.header('Cache-Control','private, no-store');
    const actor = resolveRequestActor(c);
    if (!actor.userId || (!actor.verifiedByJwt && process.env.NODE_ENV !== 'test') ||
      resolveCallerPlatformRoleRepo(actor.userId, actor.userEmail ?? '') !== 'NONE')
      return c.json({ error: 'Se requiere una sesión verificada del despacho.' },403);
    const body = await c.req.json();
    const team = c.req.path.endsWith('/fiscal-dossier-team');
    const { company,err } = resolveBodyCompany(c, body, team || body.action === 'approve' ? 'CONTADOR' : 'AUXILIAR');
    if (err || !company) return err!;
    const result = team ? manageTeam(company.id,actor.userId,actor.userEmail ?? '',body.change)
      : runDossierCommand(company.id,actor.userId,actor.userEmail ?? '',body.month,body);
    if (!result) return c.json({ error: 'Se requiere una asignación activa del despacho para esta empresa.' },403);
    return c.json(result);
  } catch (err) { return routeErr(c,err); }
});
