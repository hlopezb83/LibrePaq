import { Hono } from 'hono';
import { readBodyCompanyId, readQueryCompanyId, resolveRequestActor } from '../auth-actor';
import { batchUploadCfdiXmlStrings, deleteCfdiRecord, getCfdiDocuments, getCfdiXml, insertParsedCfdiRecord, verifyCfdisSatBatchRepo, verifyCfdiStatusViaSatSoap } from '../db';
import { getEntityCompanyIdRepo } from '../repositories/entity-ownership.repo';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { parseForeignDocument } from '../../shared/foreign-input';
import { isJsonRecord } from '../../shared/json-record';
import { insertForeignNoCfdiRecord } from '../repositories/cfdi-batch.repo';
import { unlinkReversedCancelledCfdisRepo } from '../repositories/cfdi-unlink.repo';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';
import { registrarPolizasCfdi } from './cfdi-posting.routes';

import { vaultRoutes } from './vault.routes';

export const cfdiRoutes = new Hono();
cfdiRoutes.route('/', vaultRoutes);

cfdiRoutes.get('/cfdis', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  return c.json(getCfdiDocuments(q.companyId, { cancelledOnly: c.req.query('cancelled') === 'true' }));
});

cfdiRoutes.post('/cfdis/upload', async (c) => {
  try {
    const body: unknown = await c.req.json();
    if (!isJsonRecord(body)) return c.json({ error: 'Se esperaba un comprobante.' }, 400);
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const company = getAuthorizedCompanyForRoute(c, cid.companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    if (typeof body.xmlRaw === 'string' && body.xmlRaw.trim().length > 0 && !body.isForeignNoCfdi) {
      const parsed = parseCfdiXmlString(body.xmlRaw, { requireStamp: true });
      const created = insertParsedCfdiRecord(company, parsed);
      tryRecordCompanyAuditLog(c, company.id, 'UPLOAD_CFDI', 'cfdi', created.id, { uuid: created.uuid });
      return c.json(created, 201);
    }

    const foreign = parseForeignDocument(body);
    if (!foreign || foreign.companyId !== cid.companyId) {
      return c.json({ error: 'Datos incompletos o inválidos del comprobante sin XML.' }, 400);
    }
    const created = insertForeignNoCfdiRecord(company, foreign);
    tryRecordCompanyAuditLog(c, company.id, 'UPLOAD_FOREIGN_CFDI', 'cfdi', created.id, { uuid: created.uuid });
    return c.json(created, 201);
  } catch (err) {
    const { message, status } = errorStatus(err, 409);
    return c.json({ error: message }, status);
  }
});

cfdiRoutes.post('/cfdis/batch-upload', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const company = getAuthorizedCompanyForRoute(c, cid.companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

    const xmlList = Array.isArray(body.xmlList)
      ? body.xmlList.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];

    const result = batchUploadCfdiXmlStrings(company, xmlList);
    return c.json(result, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

registrarPolizasCfdi(cfdiRoutes);

cfdiRoutes.delete('/cfdis/:id', (c) => {
  try {
    const cfdiId = c.req.param('id');
    const companyId = getEntityCompanyIdRepo('cfdi_documents', cfdiId);
    if (!companyId) return c.json({ error: 'CFDI no encontrado en el ADD.' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const res = deleteCfdiRecord(cfdiId);
    if (!res.found) return c.json({ error: 'CFDI no encontrado en el ADD.' }, 404);
    if (res.hasPoliza) {
      return c.json(
        {
          error:
            'No se puede eliminar un CFDI que ya está contabilizado. Elimina primero su póliza contable asociada.'
        },
        400
      );
    }
    return c.json({ deleted: true });
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

cfdiRoutes.get('/cfdis/:id/xml', (c) => {
  const cfdiId = c.req.param('id');
  const companyId = getEntityCompanyIdRepo('cfdi_documents', cfdiId);
  if (!companyId) return c.json({ error: 'CFDI o XML no encontrado.' }, 404);
  const denied = assertRouteCompanyAccess(c, companyId);
  if (denied) return denied;

  const xml = getCfdiXml(cfdiId);
  if (!xml) return c.json({ error: 'CFDI o XML no encontrado.' }, 404);
  return c.json({ xmlRaw: xml });
});

cfdiRoutes.post('/cfdis/:id/verify-sat', async (c) => {
  try {
    const cfdiId = c.req.param('id');
    const companyId = getEntityCompanyIdRepo('cfdi_documents', cfdiId);
    if (!companyId) return c.json({ error: 'CFDI no encontrado en el ADD.' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const res = await verifyCfdiStatusViaSatSoap(cfdiId);
    return c.json(res);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

cfdiRoutes.post('/companies/:companyId/cfdis/verify-sat-batch', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const { userId } = resolveRequestActor(c);
    const body = (await c.req.json().catch(() => ({}))) as { cfdiIds?: unknown };
    const cfdiIds = Array.isArray(body.cfdiIds)
      ? Array.from(
          new Set(body.cfdiIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
        )
      : [];
    const res = await verifyCfdisSatBatchRepo(companyId, cfdiIds, userId);
    return c.json(res);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

cfdiRoutes.post('/cfdis/unlink-reversed', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const cfdiIds = Array.isArray(body.cfdiIds)
      ? Array.from(
          new Set(body.cfdiIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
        )
      : [];
    const reversePolizaId =
      typeof body.reversePolizaId === 'string' && body.reversePolizaId.trim().length > 0
        ? body.reversePolizaId.trim()
        : undefined;

    const result = unlinkReversedCancelledCfdisRepo(cid.companyId, cfdiIds, reversePolizaId);
    return c.json(result);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});
