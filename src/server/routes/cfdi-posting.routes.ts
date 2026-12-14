import { Hono } from 'hono';
import { rejectNonStringBodyCompanyId, resolveRequestActor } from '../auth-actor';
import { batchGenerateAutoPolizasFromCfdiIds, generateAutoPolizaFromCfdiId } from '../db';
import { getEntityCompanyIdRepo, listDistinctCfdiCompanyIdsRepo } from '../repositories/entity-ownership.repo';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';

function parseAutoPolizaOverrides(body: Record<string, unknown>) {
  const rawPct = body.deductiblePct;
  const deductiblePct =
    rawPct !== undefined && rawPct !== null && rawPct !== '' && Number.isFinite(Number(rawPct))
      ? Number(rawPct)
      : undefined;
  const rawGroup = typeof body.groupingMode === 'string' ? body.groupingMode.trim().toUpperCase() : '';
  const groupingMode: BatchPolizaGroupingMode | undefined =
    rawGroup === 'PER_CFDI' || rawGroup === 'BY_DAY' || rawGroup === 'BY_RFC' || rawGroup === 'BY_NOMINA'
      ? rawGroup
      : undefined;
  const businessSegmentId =
    typeof body.businessSegmentId === 'string' && body.businessSegmentId.trim().length > 0
      ? body.businessSegmentId.trim()
      : undefined;
  return {
    operationAccountCode: body.operationAccountCode ? String(body.operationAccountCode) : undefined,
    counterAccountCode: body.counterAccountCode ? String(body.counterAccountCode) : undefined,
    deductiblePct,
    ...(groupingMode ? { groupingMode } : {}),
    ...(businessSegmentId ? { businessSegmentId } : {}),
    ...(body.allowEfos69B === true ? { allowEfos69B: true } : {}),
    ...(body.allowOverAppliedCredit === true ? { allowOverAppliedCredit: true } : {})
  };
}

export function registrarPolizasCfdi(cfdiRoutes: Hono) {
  cfdiRoutes.post('/cfdis/batch-auto-poliza', async (c) => {
    try {
      const body = (await c.req.json()) as Record<string, unknown>;
      const nonStr = rejectNonStringBodyCompanyId(c, body);
      if (nonStr) return nonStr;
      const cfdiIds = Array.isArray(body.cfdiIds)
        ? Array.from(
            new Set(body.cfdiIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
          )
        : [];

      if (cfdiIds.length > 0) {
        for (const companyId of listDistinctCfdiCompanyIdsRepo(cfdiIds)) {
          const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
          if (denied) return denied;
        }
      }

      const actor = resolveRequestActor(c);
      const result = batchGenerateAutoPolizasFromCfdiIds(cfdiIds, parseAutoPolizaOverrides(body), actor);
      const cidLogged = new Set(result.createdPolizas.map((p) => p.companyId));
      for (const cid of cidLogged) {
        tryRecordCompanyAuditLog(c, cid, 'BATCH_AUTO_POLIZA_CFDI', 'cfdi', null, { created: result.created });
      }
      return c.json(result, 201);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });

  cfdiRoutes.post('/cfdis/:id/auto-poliza', async (c) => {
    try {
      const cfdiId = c.req.param('id');
      const companyId = getEntityCompanyIdRepo('cfdi_documents', cfdiId);
      if (!companyId) return c.json({ error: 'CFDI no encontrado en el ADD.' }, 404);
      const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
      if (denied) return denied;

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const nonStr = rejectNonStringBodyCompanyId(c, body);
      if (nonStr) return nonStr;
      const actor = resolveRequestActor(c);
      const created = generateAutoPolizaFromCfdiId(cfdiId, parseAutoPolizaOverrides(body), actor);
      tryRecordCompanyAuditLog(c, companyId, 'AUTO_POLIZA_CFDI', 'poliza', created.id, { cfdiId });
      return c.json(created, 201);
    } catch (err) {
      const { message, status } = errorStatus(err);
      return c.json({ error: message }, status);
    }
  });
}
