import { supabase, getRequiredSupabase } from '../supabase';
import {
  buildDashboardKpisFromTrialBalance,
  buildMonthlyTrendFromPolizas,
  type DashboardTrendPolizaInput
} from '../../shared/engine/dashboard.engine';
import {
  computeFinancialStatementsData,
  type JoinedPolizaMovementInput
} from '../../shared/engine/financial-reports.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import type { DashboardSummary, FinancialStatementsResponse } from '../../shared/types';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalWorkpaper } from './supabase-fiscal-workpaper';
import { supabasePolizas } from './supabase-polizas';
import { getSatXml as getSatAnexo24Xml } from './supabase-sat-xml';

export const supabaseReportsAndDashboard = {
  async getReports(
    companyId: string,
    year?: number,
    period?: number,
    options?: { ignoreCierreAnual?: boolean }
  ): Promise<FinancialStatementsResponse> {
    if (!supabase) throw new Error('Supabase no disponible');

    const { data: cRow } = await getRequiredSupabase().from('companies').select('*').eq('id', companyId).maybeSingle();
    const company = cRow ? mapSupabaseCompany(cRow) : null;
    if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);

    const ejercicio = year || company.currentYear;
    const periodo = period || company.currentPeriod;

    // Obtener cuentas y movimientos concurrentemente para eliminar latencia de cascada en red
    const [rawAccounts, movs] = await Promise.all([
      fetchAllRows(async (from, to) =>
        getRequiredSupabase().from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).range(from, to)
      ),
      fetchAllRows(async (from, to) =>
        getRequiredSupabase()
          .from('poliza_movements')
          .select('account_id, cargo, abono, polizas!inner(company_id, ejercicio, periodo, origin)')
          .eq('polizas.company_id', company.id)
          .lte('polizas.ejercicio', ejercicio)
          .order('id', { ascending: true })
          .range(from, to)
      )
    ]);

    const typedMovs = movs as unknown as JoinedPolizaMovementInput[];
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

    const [cfdis, polizas, fiscalWorkpaper] = await Promise.all([
      supabaseCfdi.getCfdis(company.id),
      supabasePolizas.getPolizas(company.id, y, p),
      supabaseFiscalWorkpaper.getFiscalWorkpaper(company.id, y, p).catch(() => null)
    ]);
    const { kpis, recentPolizas, pendingCfdis } = buildDashboardKpisFromTrialBalance({
      trialBalance: report.trialBalance,
      polizas,
      cfdis,
      year: y,
      period: p,
      fiscalWorkpaper
    });

    const startM = Math.max(1, Math.min(7, p - 5));
    const months = Array.from({ length: 6 }, (_, i) => startM + i);

    let monthlyTrend = months.map((mIdx) => {
      const mesObj = MESES_SAT.find((m) => m.periodo === mIdx);
      return {
        periodo: mIdx,
        mesNombre: mesObj?.corto || `M${mIdx}`,
        ingresos: mIdx === p ? kpis.ingresosPeriodo : 0,
        egresos: mIdx === p ? kpis.egresosPeriodo : 0,
        utilidad: mIdx === p ? kpis.utilidadNeta : 0
      };
    });

    if (supabase) {
      try {
        const rawMovs = await fetchAllRows(async (from, to) =>
          getRequiredSupabase()
            .from('poliza_movements')
            .select('cargo, abono, polizas!inner(company_id, ejercicio, periodo), accounts!inner(type, code, sat_group_code)')
            .eq('polizas.company_id', company.id)
            .eq('polizas.ejercicio', y)
            .gte('polizas.periodo', startM)
            .lte('polizas.periodo', startM + 5)
            .in('accounts.type', ['INGRESOS', 'COSTOS', 'GASTOS'])
            .order('id', { ascending: true })
            .range(from, to)
        );

        const tMovs = rawMovs as unknown as Array<{
          cargo: number | null;
          abono: number | null;
          polizas: { periodo: number } | { periodo: number }[] | null;
          accounts:
            | { type?: string; code?: string | null; sat_group_code?: string | null }
            | { type?: string; code?: string | null; sat_group_code?: string | null }[]
            | null;
        }>;

        if (tMovs.length > 0) {
          const byPeriod = new Map<number, DashboardTrendPolizaInput['poliza_movements']>();
          for (const mov of tMovs) {
            const pol = Array.isArray(mov.polizas) ? mov.polizas[0] : mov.polizas;
            const acc = Array.isArray(mov.accounts) ? mov.accounts[0] : mov.accounts;
            const per = Number(pol?.periodo || 0);
            if (!per) continue;
            const list = byPeriod.get(per) ?? [];
            list.push({ cargo: mov.cargo, abono: mov.abono, accounts: acc ?? null });
            byPeriod.set(per, list);
          }
          const tPols: DashboardTrendPolizaInput[] = [...byPeriod.entries()].map(
            ([periodo, poliza_movements]) => ({ periodo, poliza_movements })
          );
          monthlyTrend = buildMonthlyTrendFromPolizas(months, tPols);
        }
      } catch {
        // Fallback a tendencia mono-periodo
      }
    }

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
