import { type Context } from 'hono';
import { readBodyCompanyId, readQueryCompanyId } from '../auth-actor';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';

export function resolveQueryCompany(c: Context) {
  const q = readQueryCompanyId(c);
  if (!q.ok) return { err: q.response, company: null };
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return { err: denied, company: null };
  const company = getAuthorizedCompanyForRoute(c, q.companyId);
  return company ? { err: null, company } : { err: c.json({ error: 'Empresa no encontrada' }, 404), company: null };
}

export function resolveBodyCompany(c: Context, body: Record<string, unknown>, minRole?: DespachoRole) {
  const cid = readBodyCompanyId(c, body);
  if (!cid.ok) return { err: cid.response, company: null };
  const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole });
  if (denied) return { err: denied, company: null };
  const company = getAuthorizedCompanyForRoute(c, cid.companyId);
  return company ? { err: null, company } : { err: c.json({ error: 'Empresa no encontrada' }, 404), company: null };
}

export function routeErr(c: Context, err: unknown) {
  const { message, status } = errorStatus(err);
  return c.json({ error: message }, status);
}
