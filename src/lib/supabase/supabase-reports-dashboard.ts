import { loadBankEligibility } from '../bank-registry';
import type { DashboardLoad } from './supabase-workpaper-year';
import { getRequiredSupabase, supabase } from '../supabase';
import { buildDashboardKpisFromTrialBalance, buildMonthlyTrendFromPolizas } from '../../shared/engine/dashboard.engine';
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
import { canReadExerciseReports } from '../rebuild-year';
import { loadExerciseReport } from '../rebuild-reports';

export const supabaseReportsAndDashboard = {
  async getReports(
    companyId: string,
    year?: number,
    period?: number,
    options?: { ignoreCierreAnual?: boolean; ejercicio?: number; periodo?: number; activeExercise?: true },
    shared?: DashboardLoad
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

    let companyRow: Record<string, unknown> | null;
    let catalogAccounts: FinancialStatementsResponse['trialBalance'];
    let typedMovs: JoinedPolizaMovementInput[];
    let simulation: FinancialStatementsResponse['simulation'];

    // El tablero, cierre, XML y demás consumidores operativos no solicitan esta opción.
    const preview = !shared && options?.activeExercise && canReadExerciseReports();
    if (requestedYear && !preview) {
      const [compRes, accs, movs] = await Promise.all([
        getRequiredSupabase().from('companies').select('*').eq('id', companyId).maybeSingle(),
        fetchAccounts(),
        fetchCompanyMovementSummary(companyId, requestedYear)
      ]);
      companyRow = compRes.data as Record<string, unknown> | null;
      catalogAccounts = await loadBankEligibility(companyId, accs.map(mapSupabaseAccount));
      typedMovs = movs;
    } else {
      const { data: cRow } = await getRequiredSupabase()
        .from('companies')
        .select('*')
        .eq('id', companyId)
        .maybeSingle();
      companyRow = cRow as Record<string, unknown> | null;
      const mappedForYear = companyRow ? mapSupabaseCompany(companyRow) : null;
      if (!mappedForYear || mappedForYear.id !== companyId) throw new Error(`Empresa no encontrada: ${companyId}`);
      const reportYear = requestedYear ?? mappedForYear.currentYear;
      const version = preview && await loadExerciseReport(companyId, reportYear, requestedPeriod ?? mappedForYear.currentPeriod);
      if (version) {
        ({ accounts: catalogAccounts, movements: typedMovs, simulation } = version);
      } else {
        const [rawAccounts, movs] = await Promise.all([fetchAccounts(), fetchCompanyMovementSummary(companyId, reportYear)]);
        catalogAccounts = await loadBankEligibility(companyId, rawAccounts.map(mapSupabaseAccount));
        typedMovs = movs;
      }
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

    if (shared) shared.report = { company, ejercicio, catalogAccounts, movementSummary: typedMovs };
    const report = computeFinancialStatementsData(
      company,
      catalogAccounts,
      effectiveMovs,
      ejercicio,
      periodo
    );
    return simulation ? { ...report, simulation } : report;
  },

  async getDashboard(
    companyId: string,
    year?: number,
    period?: number
  ): Promise<DashboardSummary> {
    const shared: DashboardLoad = {};
    const report = await this.getReports(companyId, year, period, undefined, shared);
    const company = report.company;
    const y = year || company.currentYear;
    const p = period || company.currentPeriod;

    const [fiscalWorkpaper, trendPolizas] = await Promise.all([
      supabaseFiscalWorkpaper.getFiscalWorkpaper(company.id, y, p, shared).catch(() => null),
      fetchMonthlyTrendPolizas(company.id, y).catch(() => null)
    ]);
    const [cfdis, polizas] = shared.sources
      ? [shared.sources.cfdis, shared.sources.yearPolizas.filter(pol => pol.periodo === p)] as const
      : await Promise.all([
          supabaseCfdi.getCfdis(company.id, { ejercicio: y, periodo: p, includeXml: false }),
          supabasePolizas.getPolizas(company.id, y, p)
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
    const monthlyTrend = trendPolizas === null ? [] :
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
      trendUnavailable: trendPolizas === null,
      recentPolizas,
      fiscalWorkpaper: fiscalWorkpaper ?? undefined,
      pendingCfdis: pendingCfdis.map(doc => ({ ...doc, xmlRaw: '' }))
    };
  },

  getSatXml: getSatAnexo24Xml
};
