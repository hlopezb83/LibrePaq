import { Hono } from 'hono';
import {
  computeMonthlyTrendFast,
  computeTrialBalance,
  getCfdiDocuments,
  getFiscalWorkpaperReport,
  getPolizas
} from '../db';
import { buildDashboardKpisFromTrialBalance } from '../../shared/engine/dashboard.engine';
import { resolveRequestActor } from '../auth-actor';
import { resolveQueryCompany, queryPeriod } from './route-helpers';
import type { DashboardSummary } from '../../shared/types';

export const dashboardRoutes = new Hono();

dashboardRoutes.get('/dashboard', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err) return err;

  const { year, period } = queryPeriod(c, company);

  const trialBalance = computeTrialBalance(company.id, year, period);
  const polizas = getPolizas(company.id, year, period);
  const cfdis = getCfdiDocuments(company.id);
  let fiscalWorkpaper: ReturnType<typeof getFiscalWorkpaperReport> | null;
  try {
    const { userId, userEmail } = resolveRequestActor(c);
    fiscalWorkpaper = getFiscalWorkpaperReport(company.id, year, period, userId, userEmail, { trialBalance, polizas, cfdis });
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

  const monthsToQuery = Array.from({ length: 12 }, (_, idx) => idx + 1);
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
