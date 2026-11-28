import { Hono } from 'hono';
import {
  computeMonthlyTrendFast,
  computeTrialBalance,
  getCfdiDocuments,
  getFiscalWorkpaperReport,
  getPolizas
} from '../db';
import { buildDashboardKpisFromTrialBalance } from '../../shared/engine/dashboard.engine';
import { readQueryCompanyId } from '../auth-actor';
import { resolveYearAndPeriod } from '../validators';
import { assertRouteCompanyAccess, getAuthorizedCompanyForRoute } from './route-helpers';
import type { DashboardSummary } from '../../shared/types';

export const dashboardRoutes = new Hono();

dashboardRoutes.get('/dashboard', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return denied;
  const company = getAuthorizedCompanyForRoute(c, q.companyId);
  if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);

  const { year, period } = resolveYearAndPeriod(
    c.req.query('year'),
    c.req.query('period'),
    company
  );

  const trialBalance = computeTrialBalance(company.id, year, period);
  const polizas = getPolizas(company.id, year, period);
  const cfdis = getCfdiDocuments(company.id);
  let fiscalWorkpaper = null;
  try {
    fiscalWorkpaper = getFiscalWorkpaperReport(company.id, year, period);
  } catch {
    fiscalWorkpaper = null;
  }

  const { kpis, recentPolizas, pendingCfdis } = buildDashboardKpisFromTrialBalance({
    trialBalance,
    polizas,
    cfdis,
    year,
    period,
    fiscalWorkpaper
  });

  const startMonth = Math.max(1, Math.min(7, period - 5));
  const monthsToQuery = Array.from({ length: 6 }, (_, idx) => startMonth + idx);
  const monthlyTrend = computeMonthlyTrendFast(company.id, year, monthsToQuery);

  const summary: DashboardSummary = {
    company,
    kpis,
    monthlyTrend,
    recentPolizas,
    pendingCfdis
  };

  return c.json(summary);
});
