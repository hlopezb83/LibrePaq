import { readTemplateMovements } from '../../shared/accounting-json';
import { Hono } from 'hono';
import { readBodyCompanyId, readQueryCompanyId, resolveRequestActor } from '../auth-actor';
import { closeYearPolizaTransaction, reclassifyAccountMovements } from '../db';
import { resolveYearAndPeriod } from '../validators';
import type { PolizaType } from '../../shared/types';
import { createBusinessSegmentRepo, createPolizaTemplateRepo, deleteBusinessSegmentRepo, deletePolizaTemplateRepo, getSegmentFinancialStatementsRepo, listBusinessSegmentsRepo, listPolizaTemplatesRepo, updateBusinessSegmentRepo, updatePolizaTemplateRepo } from '../repositories/segments-templates.repo';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';

export function registrarCierresYSegmentos(polizasRoutes: Hono) {
  polizasRoutes.post('/polizas/close-year', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, body);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR', blockDemoWrite: true });
      if (denied) return denied;
      const switchToPeriod13 =
        body.switchToPeriod13 !== undefined ? Boolean(body.switchToPeriod13) : true;
      const company = getAuthorizedCompanyForRoute(c, cid.companyId);
      if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

      const rawEjercicio = body.ejercicio ?? body.year;
      const targetEjercicio =
        rawEjercicio !== undefined && rawEjercicio !== null && rawEjercicio !== ''
          ? Number(rawEjercicio)
          : company.currentYear;
      if (!Number.isInteger(targetEjercicio) || targetEjercicio < 2000 || targetEjercicio > 2100) {
        return c.json({ error: 'El ejercicio fiscal debe estar entre 2000 y 2100.' }, 400);
      }

      const res = closeYearPolizaTransaction(company.id, targetEjercicio, switchToPeriod13);
      return c.json(res);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.post('/polizas/reclassify-account', async (c) => {
    try {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, body);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR', blockDemoWrite: true });
      if (denied) return denied;

      const result = reclassifyAccountMovements({
        companyId: cid.companyId,
        fromAccountId: String(body.fromAccountId ?? ''),
        toAccountId: String(body.toAccountId ?? ''),
        ejercicio: Number(body.ejercicio ?? 2026),
        periodFrom: body.periodFrom !== undefined ? Number(body.periodFrom) : undefined,
        periodTo: body.periodTo !== undefined ? Number(body.periodTo) : undefined
      });
      return c.json(result);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.get('/poliza-templates', (c) => {
    const q = readQueryCompanyId(c);
    if (!q.ok) return q.response;
    const denied = assertRouteCompanyAccess(c, q.companyId);
    if (denied) return denied;
    return c.json(listPolizaTemplatesRepo(q.companyId));
  });

  polizasRoutes.post('/poliza-templates', async (c) => {
    try {
      const raw = (await c.req.json()) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, raw);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
      if (denied) return denied;
      const movementsJson = readTemplateMovements(raw.movementsJson);
      if (!movementsJson.length) return c.json({ error: 'Partidas de la plantilla inválidas.' }, 400);
      return c.json(createPolizaTemplateRepo({
        companyId: cid.companyId, name: String(raw.name ?? ''), tipo: (String(raw.tipo ?? 'DIARIO') as PolizaType),
        conceptoDefault: String(raw.conceptoDefault ?? ''), movementsJson
      }), 201);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.put('/poliza-templates/:id', async (c) => {
    try {
      const raw = (await c.req.json()) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, raw);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
      if (denied) return denied;
      const movementsJson = readTemplateMovements(raw.movementsJson);
      if (!movementsJson.length) return c.json({ error: 'Partidas de la plantilla inválidas.' }, 400);
      const updated = updatePolizaTemplateRepo(c.req.param('id'), cid.companyId, {
        name: String(raw.name ?? ''), tipo: (String(raw.tipo ?? 'DIARIO') as PolizaType),
        conceptoDefault: String(raw.conceptoDefault ?? ''), movementsJson
      });
      return updated ? c.json(updated) : c.json({ error: 'Plantilla no encontrada' }, 404);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.delete('/poliza-templates/:id', (c) => {
    const q = readQueryCompanyId(c);
    if (!q.ok) return q.response;
    const denied = assertRouteCompanyAccess(c, q.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const deleted = deletePolizaTemplateRepo(c.req.param('id'), q.companyId);
    return c.json({ deleted });
  });

  polizasRoutes.get('/business-segments', (c) => {
    const q = readQueryCompanyId(c);
    if (!q.ok) return q.response;
    const denied = assertRouteCompanyAccess(c, q.companyId);
    if (denied) return denied;
    return c.json(listBusinessSegmentsRepo(q.companyId));
  });

  polizasRoutes.post('/business-segments', async (c) => {
    try {
      const raw = (await c.req.json()) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, raw);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
      if (denied) return denied;
      return c.json(createBusinessSegmentRepo({
        companyId: cid.companyId, code: String(raw.code ?? ''), name: String(raw.name ?? ''),
        parentId: raw.parentId ? String(raw.parentId) : null, isActive: raw.isActive === undefined ? true : Boolean(raw.isActive)
      }), 201);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.put('/business-segments/:id', async (c) => {
    try {
      const raw = (await c.req.json()) as Record<string, unknown>;
      const cid = readBodyCompanyId(c, raw);
      if (!cid.ok) return cid.response;
      const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
      if (denied) return denied;
      const updated = updateBusinessSegmentRepo(c.req.param('id'), cid.companyId, {
        code: String(raw.code ?? ''), name: String(raw.name ?? ''),
        parentId: raw.parentId ? String(raw.parentId) : null, isActive: raw.isActive === undefined ? true : Boolean(raw.isActive)
      });
      return updated ? c.json(updated) : c.json({ error: 'Segmento no encontrado' }, 404);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  polizasRoutes.delete('/business-segments/:id', (c) => {
    const q = readQueryCompanyId(c);
    if (!q.ok) return q.response;
    const denied = assertRouteCompanyAccess(c, q.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const deleted = deleteBusinessSegmentRepo(c.req.param('id'), q.companyId);
    return c.json({ deleted });
  });

  polizasRoutes.get('/reports/by-segment', (c) => {
    const q = readQueryCompanyId(c);
    if (!q.ok) return q.response;
    const denied = assertRouteCompanyAccess(c, q.companyId);
    if (denied) return denied;
    const company = getAuthorizedCompanyForRoute(c, q.companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);
    const segmentId = String(c.req.query('segmentId') || '').trim();
    if (!segmentId) return c.json({ error: 'segmentId requerido' }, 400);
    const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
    const data = getSegmentFinancialStatementsRepo(company.id, year, period, segmentId, resolveRequestActor(c));
    if (!data) return c.json({ error: 'No se pudo calcular el reporte por segmento' }, 404);
    return c.json(data);
  });
}
