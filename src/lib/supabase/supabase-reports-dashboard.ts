import { getRequiredSupabase, supabase } from '../supabase';
import { buildDashboardKpisFromTrialBalance, buildMonthlyTrendFromPolizas, type DashboardTrendPolizaInput } from '../../shared/engine/dashboard.engine';
import { computeFinancialStatementsData, type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import type { DashboardSummary, FinancialStatementsResponse } from '../../shared/types';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalWorkpaper } from './supabase-fiscal-workpaper';
import { supabasePolizas } from './supabase-polizas';
import { getSatXml as getSatAnexo24Xml } from './supabase-sat-xml';
import { fetchCompanyMovementSummary } from './supabase-movement-summary';
export { fetchCompanyMovementSummary } from './supabase-movement-summary';
import { fetchMonthlyTrendPolizas } from './supabase-dashboard-trend';

export const supabaseReportsAndDashboard = {
  async getReports(
    companyId: string,
    year?: number,
    period?: number,
    options?: { ignoreCierreAnual?: boolean; ejercicio?: number; periodo?: number }
  ): Promise<FinancialStatementsResponse> {
    if (!supabase) throw new Error('Supabase no disponible');

    const requestedYear = year ?? options?.ejercicio;
    const requestedPeriod = period ?? options?.periodo;
    const fetchAccounts = () =>
      fetchAllRows(async (from, to) =>
        getRequiredSupabase()
          .from('accounts')
          .select('*')
          .eq('company_id', companyId)
          .order('code', { ascending: true })
          .range(from, to)
      );

    let companyRow: Record<string, unknown> | null = null;
    let rawAccounts: Record<string, unknown>[];
    let typedMovs: JoinedPolizaMovementInput[];

    if (requestedYear) {
      const [compRes, accs, movs] = await Promise.all([
        getRequiredSupabase().from('companies').select('*').eq('id', companyId).maybeSingle(),
        fetchAccounts(),
        fetchCompanyMovementSummary(companyId, requestedYear)
      ]);
      companyRow = compRes.data as Record<string, unknown> | null;
      rawAccounts = accs;
      typedMovs = movs;
    } else {
      const { data: cRow } = await getRequiredSupabase()
        .from('companies')
        .select('*')
        .eq('id', companyId)
        .maybeSingle();
      companyRow = cRow as Record<string, unknown> | null;
      const mappedForYear = companyRow ? mapSupabaseCompany(companyRow) : null;
      if (!mappedForYear) throw new Error(`Empresa no encontrada: ${companyId}`);
      [rawAccounts, typedMovs] = await Promise.all([
        fetchAccounts(),
        fetchCompanyMovementSummary(mappedForYear.id, mappedForYear.currentYear)
      ]);
    }

    const company = companyRow ? mapSupabaseCompany(companyRow) : null;
    if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);

    const ejercicio = requestedYear || company.currentYear;
    const periodo = requestedPeriod || company.currentPeriod;

    const effectiveMovs = options?.ignoreCierreAnual
      ? typedMovs.filter((row) => {
          const p = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
          return !(p && p.ejercicio === ejercicio && p.periodo === periodo && p.origin === 'CIERRE_ANUAL');
        })
      : typedMovs;

    return computeFinancialStatementsData(
      company,
      rawAccounts.map(mapSupabaseAccount),
      effectiveMovs,
      ejercicio,
      periodo
    );
  },

  async getDashboard(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<DashboardSummary> {
    const report = await this.getReports(companyId, year, period);
    const company = report.company;
    const y = year || company.currentYear;
    const p = period || company.currentPeriod;

    const [cfdis, polizas, fiscalWorkpaper, trendPolizas] = await Promise.all([
      supabaseCfdi.getCfdis(company.id, { ejercicio: y, periodo: p, includeXml: false }),
      supabasePolizas.getPolizas(company.id, y, p),
      supabaseFiscalWorkpaper.getFiscalWorkpaper(company.id, y, p).catch(() => null),
      fetchMonthlyTrendPolizas(company.id, y).catch(() => [] as DashboardTrendPolizaInput[])
    ]);

    const { kpis, recentPolizas, pendingCfdis } = buildDashboardKpisFromTrialBalance({
      trialBalance: report.trialBalance,
      polizas,
      cfdis,
      year: y,
      period: p,
      fiscalWorkpaper
    });

    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const monthlyTrend =
      trendPolizas.length > 0
        ? buildMonthlyTrendFromPolizas(months, trendPolizas)
        : months.map((mIdx) => {
            const mesObj = MESES_SAT.find((m) => m.periodo === mIdx);
            return {
              periodo: mIdx,
              mesNombre: mesObj?.corto || `M${mIdx}`,
              ingresos: mIdx === p ? kpis.ingresosPeriodo : 0,
              egresos: mIdx === p ? kpis.egresosPeriodo : 0,
              utilidad: mIdx === p ? kpis.utilidadNeta : 0
            };
          });

    return {
      company,
      kpis,
      monthlyTrend,
      recentPolizas,
      pendingCfdis
    };
  },

  getSatXml: getSatAnexo24Xml
};
