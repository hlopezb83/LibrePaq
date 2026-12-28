import { Hono, type Context } from 'hono';
import { readQueryCompanyId, rejectNonStringBodyCompanyId, resolveRequestActor } from '../auth-actor';
import { createPolizaTransaction, deletePolizaTransaction, getPolizas, updatePolizaTransaction } from '../db';
import { getPolizaById } from '../repositories/polizas.repo';
import { polizaBankImpact } from '../repositories/polizas-bank-impact';
import { getEntityCompanyIdRepo } from '../repositories/entity-ownership.repo';
import { transitionPolizaReviewStatus } from '../repositories/polizas-review.repo';
import { getEffectiveCompanyRoleRepo } from '../repositories/workspace-members.repo';
import { resolveYearAndPeriod, validatePolizaPayload } from '../validators';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { PolizaReviewStatus } from '../../shared/types';
import { extractMovementExtraFields } from '../repositories/segments-templates.repo';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';
import { registrarCierresYSegmentos } from './polizas-special.routes';

function resolveActorInfo(c: Context, companyId: string) {
  const actor = resolveRequestActor(c);
  const eff = getEffectiveCompanyRoleRepo(companyId, actor.userId, actor.userEmail);
  return { role: eff.role, label: actor.userName || actor.userEmail || actor.userId || 'usuario' };
}

function extractFxMovementFields(raw: unknown) {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const opt = (v: unknown) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const cargoMe = opt(r.cargoMe ?? r.cargo_me);
  const abonoMe = opt(r.abonoMe ?? r.abono_me);
  const tc = opt(r.tipoCambio ?? r.tipo_cambio);
  return {
    ...(cargoMe !== undefined ? { cargoMe } : {}),
    ...(abonoMe !== undefined ? { abonoMe } : {}),
    ...(tc !== undefined ? { tipoCambio: tc !== null && tc > 0 ? tc : null } : {})
  };
}

export const polizasRoutes = new Hono();
polizasRoutes.get('/polizas', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const company = getAuthorizedCompanyForRoute(c, q.companyId);
  if (!company) return c.json([]);
  const rawPeriod = c.req.query('period');
  const exactId = c.req.query('polizaId');
  if (exactId) {
    const p = getPolizaById(exactId, company.id);
    const matches = p && (!c.req.query('year') || p.ejercicio === Number(c.req.query('year'))) &&
      (!rawPeriod || rawPeriod === 'ALL' || p.periodo === Number(rawPeriod));
    return c.json(matches ? [p] : []);
  }
  if (rawPeriod === 'ALL') {
    const { year } = resolveYearAndPeriod(c.req.query('year'), undefined, company);
    return c.json(getPolizas(company.id, year, undefined));
  }

  const { year, period } = resolveYearAndPeriod(c.req.query('year'), rawPeriod, company);
  return c.json(getPolizas(company.id, year, period));
});
polizasRoutes.get('/polizas/:id/bank-impact', (c) => {
  c.header('Cache-Control', 'private, no-store');
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId, { requireWrite: true, blockDemoWrite: true });
  if (denied) return denied;
  const actor = resolveRequestActor(c);
  if (!actor.userId || actor.userId !== c.req.header('X-Expected-Actor')) {
    return c.json({ error: 'La sesión cambió.' }, 401);
  }
  try {
    const impact = polizaBankImpact(q.companyId, c.req.param('id'));
    if (!impact) return c.json({ error: 'Póliza no encontrada en esta empresa.' }, 404);
    return c.json(impact);
  } catch {
    return c.json({ error: 'No se pudieron verificar los cruces de la póliza.' }, 409);
  }
});
polizasRoutes.post('/polizas', async (c) => {
  try {
    const raw = (await c.req.json()) as Record<string, unknown>;
    const nonStr = rejectNonStringBodyCompanyId(c, raw);
    if (nonStr) return nonStr;
    const payload = validatePolizaPayload(raw);
    const denied = assertRouteCompanyAccess(c, payload.companyId, { requireWrite: true });
    if (denied) return denied;
    const company = getAuthorizedCompanyForRoute(c, payload.companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    const resolved = resolvePolizaYearPeriod(
      payload.fecha,
      payload.periodo,
      company.currentYear,
      company.currentPeriod
    );

    const rawMovs = Array.isArray(raw.movements) ? raw.movements : [];
    const enrichedMovements = payload.movements.map((m, idx) => ({
      ...m,
      ...extractMovementExtraFields(rawMovs[idx]),
      ...extractFxMovementFields(rawMovs[idx])
    }));

    const { role } = resolveActorInfo(c, payload.companyId);
    const created = createPolizaTransaction({
      ...payload,
      reviewStatus: raw.reviewStatus as PolizaReviewStatus | undefined,
      actorRole: role,
      movements: enrichedMovements,
      ejercicio: resolved.ejercicio,
      periodo: resolved.periodo
    });
    tryRecordCompanyAuditLog(c, payload.companyId, 'CREATE_POLIZA', 'poliza', created.id, { tipo: created.tipo, folio: created.folio });
    return c.json(created, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

polizasRoutes.put('/polizas/:id', async (c) => {
  try {
    const polizaId = c.req.param('id');
    const raw = (await c.req.json()) as Record<string, unknown>;
    const nonStr = rejectNonStringBodyCompanyId(c, raw);
    if (nonStr) return nonStr;
    const companyId = getEntityCompanyIdRepo('polizas', polizaId);
    if (!companyId) return c.json({ error: 'Póliza no encontrada' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true });
    if (denied) return denied;

    const payload = validatePolizaPayload({
      ...raw,
      companyId: raw.companyId ?? companyId
    });
    if (payload.companyId !== companyId) {
      return c.json({ error: 'No se permite reasignar una póliza a otra empresa' }, 403);
    }
    const rawMovs = Array.isArray(raw.movements) ? raw.movements : [];
    const enrichedMovements = payload.movements.map((m, idx) => ({
      ...m,
      ...extractMovementExtraFields(rawMovs[idx]),
      ...extractFxMovementFields(rawMovs[idx])
    }));
    const { role } = resolveActorInfo(c, companyId);
    const updated = updatePolizaTransaction(polizaId, { ...payload, actorRole: role, movements: enrichedMovements });
    if (!updated) return c.json({ error: 'Póliza no encontrada' }, 404);
    tryRecordCompanyAuditLog(c, companyId, 'UPDATE_POLIZA', 'poliza', polizaId, { tipo: payload.tipo });
    return c.json({ updated: true });
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

polizasRoutes.delete('/polizas/:id', (c) => {
  try {
    const id = c.req.param('id');
    const companyId = getEntityCompanyIdRepo('polizas', id);
    if (!companyId) return c.json({ error: 'Póliza no encontrada' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true });
    if (denied) return denied;
    const { role } = resolveActorInfo(c, companyId);
    deletePolizaTransaction(id, { actorRole: role });
    tryRecordCompanyAuditLog(c, companyId, 'DELETE_POLIZA', 'poliza', id);
    return c.json({ deleted: true });
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

polizasRoutes.patch('/polizas/:id/review-status', async (c) => {
  try {
    const id = c.req.param('id');
    const companyId = getEntityCompanyIdRepo('polizas', id);
    if (!companyId) return c.json({ error: 'Póliza no encontrada' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true });
    if (denied) return denied;
    const body = (await c.req.json()) as { reviewStatus?: PolizaReviewStatus };
    const { role, label } = resolveActorInfo(c, companyId);
    const res = transitionPolizaReviewStatus({ companyId, polizaId: id, targetStatus: body.reviewStatus as PolizaReviewStatus, actorRole: role, actorLabel: label });
    tryRecordCompanyAuditLog(c, companyId, 'POLIZA_REVIEW_STATUS', 'poliza', id, { reviewStatus: body.reviewStatus });
    return c.json(res);
  } catch (err) { const { message, status } = errorStatus(err); return c.json({ error: message }, status); }
});

registrarCierresYSegmentos(polizasRoutes);
