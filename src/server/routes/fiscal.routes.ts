import { Hono } from 'hono';
import { readQueryCompanyId, resolveRequestActor } from '../auth-actor';
import { generateExchangeFluctuationPoliza, generateTaxProvisionPoliza, getCxcCxpAgingRepo, getFiscalWorkpaperReport, getPeriodLock, setPeriodLock } from '../db';
import { deleteCustomInpcEntrySqlite, listCustomInpcEntriesSqlite, upsertCustomInpcEntrySqlite } from '../repositories/fixed-assets.repo';
import { resolveYearAndPeriod } from '../validators';
import { fiscalParamsTpRoutes } from './fiscal-params-tp.routes';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';
import { registrarActivosFijos } from './fixed-assets.routes';
import { resolveQueryCompany, resolveBodyCompany, routeErr } from './fiscal-context';

import { dossierRoutes } from './fiscal-dossier.routes';

export const fiscalRoutes = new Hono();
fiscalRoutes.route('/', dossierRoutes);
fiscalRoutes.route('/', fiscalParamsTpRoutes);

// Period Locks
fiscalRoutes.get('/period-locks', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
  return c.json(getPeriodLock(company.id, year, period));
});

fiscalRoutes.post('/period-locks', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const ejercicio = Number(body.ejercicio ?? company.currentYear);
    const periodo = Number(body.periodo ?? company.currentPeriod);
    if (!Number.isInteger(ejercicio) || ejercicio < 2000 || ejercicio > 2100 || !Number.isInteger(periodo) || periodo < 1 || periodo > 13) {
      return c.json({ error: 'Ejercicio (2000–2100) o periodo (1–13) inválido.' }, 400);
    }
    const lockRes = setPeriodLock(company.id, ejercicio, periodo, Boolean(body.isLocked), String(body.notes ?? ''));
    tryRecordCompanyAuditLog(c, company.id, body.isLocked ? 'LOCK_PERIOD' : 'UNLOCK_PERIOD', 'period_lock', `${ejercicio}-${periodo}`, { ejercicio, periodo, isLocked: Boolean(body.isLocked) });
    return c.json(lockRes);
  } catch (err) {
    return routeErr(c, err);
  }
});

registrarActivosFijos(fiscalRoutes);

// Fiscal Workpaper (Día 17)
fiscalRoutes.get('/fiscal-workpaper', (c) => {
  try {
    const { err, company } = resolveQueryCompany(c);
    if (err || !company) return err!;
    const { userId, userEmail } = resolveRequestActor(c);
    const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
    return c.json(getFiscalWorkpaperReport(company.id, year, period, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fiscal-workpaper/provision-poliza', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const { year, period } = resolveYearAndPeriod(body.year !== undefined ? String(body.year) : body.ejercicio !== undefined ? String(body.ejercicio) : undefined, body.period !== undefined ? String(body.period) : body.periodo !== undefined ? String(body.periodo) : undefined, company);
    return c.json(generateTaxProvisionPoliza(company.id, year, period), 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fiscal-workpaper/exchange-poliza', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const { year, period } = resolveYearAndPeriod(body.year !== undefined ? String(body.year) : body.ejercicio !== undefined ? String(body.ejercicio) : undefined, body.period !== undefined ? String(body.period) : body.periodo !== undefined ? String(body.periodo) : undefined, company);
    return c.json(generateExchangeFluctuationPoliza(company.id, year, period), 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

// CxC / CxP Aging PPD
fiscalRoutes.get('/companies/:companyId/cxc-cxp', (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId);
    if (denied) return denied;
    const { userId, userEmail } = resolveRequestActor(c);
    return c.json(getCxcCxpAgingRepo(companyId, c.req.query('asOf') || undefined, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});

// Custom INPC Entries
fiscalRoutes.get('/custom-inpc', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  return c.json(listCustomInpcEntriesSqlite(company.id));
});

fiscalRoutes.put('/custom-inpc', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const year = Number(body.year);
    const month = Number(body.month);
    const inpcValue = Number(body.inpcValue);
    if (!Number.isInteger(year) || year < 2000 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isFinite(inpcValue) || inpcValue <= 0) {
      return c.json({ error: 'Año, mes (1-12) y valor INPC positivo son obligatorios.' }, 400);
    }
    return c.json(upsertCustomInpcEntrySqlite({ companyId: company.id, year, month, inpcValue, source: String(body.source ?? 'MANUAL') }));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

fiscalRoutes.delete('/custom-inpc', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId, { requireWrite: true, minRole: 'CONTADOR' });
  if (denied) return denied;
  const year = Number(c.req.query('year'));
  const month = Number(c.req.query('month'));
  return c.json({ deleted: deleteCustomInpcEntrySqlite(q.companyId, year, month) });
});
