import { Hono } from 'hono';
import { readQueryCompanyId } from '../auth-actor';
import { getCfdiDocuments } from '../repositories/cfdi-documents';
import { journalRows } from '../repositories/journal-index';
import { readVaultIndex } from '../repositories/vault-index';
import { vaultBlock, vaultQuery } from '../../shared/vault-query';
import { assertRouteCompanyAccess } from './route-helpers';

import { journalQuery, journalSummary } from '../../shared/journal-query';
import { getPolizas } from '../repositories/polizas-read';

import { metricName } from '../../shared/workspace-count';
import { monitorCounts, workspaceCount } from '../repositories/workspace-count';

export const vaultRoutes = new Hono();

vaultRoutes.get('/workspace/monitor', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  return c.json(monitorCounts(q.companyId));
});

vaultRoutes.get('/workspace/count', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const metric = metricName.safeParse(c.req.query('metric'));
  const year = Number(c.req.query('year')), month = Number(c.req.query('month'));
  if (!metric.success || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 13) {
    return c.json({ error: 'Indicador inválido' }, 400);
  }
  return c.json(workspaceCount(q.companyId, metric.data, year, month, c.req.query('account') ?? ''));
});

function decode(input: string | undefined): unknown {
  try { return JSON.parse(input || ''); } catch { return null; }
}

vaultRoutes.get('/journal/index', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const request = journalQuery.safeParse(decode(c.req.query('filters')));
  if (!request.success) return c.json({ error: 'Filtros inválidos' }, 400);
  const f = request.data;
  return c.json(journalSummary(journalRows(q.companyId, f), f));
});

vaultRoutes.get('/journal/rows', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const ids = vaultBlock.safeParse(decode(c.req.query('ids')));
  if (!ids.success) return c.json({ error: 'Bloque inválido' }, 400);
  return c.json(getPolizas(q.companyId, undefined, undefined, ids.data));
});

vaultRoutes.get('/vault/index', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const filters = vaultQuery.safeParse(decode(c.req.query('filters')));
  if (!filters.success) return c.json({ error: 'Filtros inválidos' }, 400);
  return c.json(readVaultIndex(q.companyId, filters.data));
});

vaultRoutes.get('/vault/rows', c => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const ids = vaultBlock.safeParse(decode(c.req.query('ids')));
  if (!ids.success) return c.json({ error: 'Bloque inválido' }, 400);
  return c.json(getCfdiDocuments(q.companyId, { ids: ids.data, includeXml: c.req.query('xml') === 'true' }));
});
