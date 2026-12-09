import { getRequiredSupabase, isCiMockRpcFallbackError, supabase } from '../supabase';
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

interface MovementSummaryRpcRow {
  account_id: string;
  ejercicio: number;
  periodo: number;
  origin: string | null;
  cargo: number | string | null;
  abono: number | string | null;
}

interface MonthlyTrendRpcRow {
  periodo: number;
  account_type: string;
  account_code: string | null;
  sat_group_code: string | null;
  cargo: number | string | null;
  abono: number | string | null;
}

const isMissingSummaryRpc = (err: { code?: string; message?: string } | null | undefined): boolean =>
  Boolean(
    err &&
      (isCiMockRpcFallbackError(err) ||
        /42883|PGRST202|does not exist|Could not find the function/i.test(
          `${err.code ?? ''} ${err.message ?? ''}`
        ))
  );

async function fetchRpcPaginated<T>(
  fnName: string,
  params: Record<string, unknown>
): Promise<{ data: T[] | null; error: { code?: string; message?: string } | null }> {
  const sb = getRequiredSupabase();
  if (typeof sb.rpc !== 'function') {
    return { data: null, error: { code: 'PGRST202', message: 'rpc not available' } };
  }
  type RpcResult = { data: T[] | null; error: { code?: string; message?: string } | null };
  type RpcBuilder = Promise<RpcResult> & { range?: (from: number, to: number) => Promise<RpcResult> };
  const initial = sb.rpc(fnName, params) as unknown as RpcBuilder;
  if (typeof initial?.range !== 'function') {
    return initial;
  }
  const pageSize = 1000;
  const rows: T[] = [];
  const firstPage = await initial.range(0, pageSize - 1);
  if (firstPage.error) return { data: null, error: firstPage.error };
  const firstItems = Array.isArray(firstPage.data) ? firstPage.data : [];
  rows.push(...firstItems);
  let offset = pageSize;
  while (firstItems.length === pageSize) {
    const nextBuilder = sb.rpc(fnName, params) as unknown as {
      range: (from: number, to: number) => Promise<RpcResult>;
    };
    const nextPage = await nextBuilder.range(offset, offset + pageSize - 1);
    if (nextPage.error) return { data: null, error: nextPage.error };
    const page = Array.isArray(nextPage.data) ? nextPage.data : [];
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return { data: rows, error: null };
}

/**
 * Obtiene movimientos agregados en SQL (`get_company_movement_summary_rpc`) mapeados a
 * `JoinedPolizaMovementInput`, evitando descargar decenas de miles de partidas crudas.
 */
export async function fetchCompanyMovementSummary(
  companyId: string,
  maxEjercicio: number
): Promise<JoinedPolizaMovementInput[]> {
  const { data: rpcRows, error: rpcErr } = await fetchRpcPaginated<MovementSummaryRpcRow>(
    'get_company_movement_summary_rpc',
    { p_company_id: companyId, p_max_ejercicio: maxEjercicio }
  );
  if (!rpcErr && Array.isArray(rpcRows)) {
    return rpcRows.map((r) => ({
      account_id: String(r.account_id),
      cargo: Number(r.cargo || 0),
      abono: Number(r.abono || 0),
      polizas: {
        company_id: companyId,
        ejercicio: Number(r.ejercicio),
        periodo: Number(r.periodo),
        origin: r.origin ?? 'MANUAL'
      }
    }));
  }
  if (rpcErr && !isMissingSummaryRpc(rpcErr)) {
    throw new Error(rpcErr.message || 'Error al consultar resumen de movimientos.');
  }

  const rawMovs = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('account_id, cargo, abono, polizas!inner(company_id, ejercicio, periodo, origin)')
      .eq('polizas.company_id', companyId)
      .lte('polizas.ejercicio', maxEjercicio)
      .order('id', { ascending: true })
      .range(from, to)
  );
  return rawMovs as unknown as JoinedPolizaMovementInput[];
}

async function fetchMonthlyTrendPolizas(
  companyId: string,
  ejercicio: number
): Promise<DashboardTrendPolizaInput[]> {
  const { data: rpcRows, error: rpcErr } = await fetchRpcPaginated<MonthlyTrendRpcRow>(
    'get_company_monthly_trend_rpc',
    { p_company_id: companyId, p_ejercicio: ejercicio }
  );
  if (!rpcErr && Array.isArray(rpcRows)) {
    const byPeriod = new Map<number, DashboardTrendPolizaInput['poliza_movements']>();
    for (const row of rpcRows) {
      const per = Number(row.periodo || 0);
      if (!per) continue;
      const list = byPeriod.get(per) ?? [];
      list.push({
        cargo: Number(row.cargo || 0),
        abono: Number(row.abono || 0),
        accounts: {
          type: row.account_type,
          code: row.account_code,
          sat_group_code: row.sat_group_code
        }
      });
      byPeriod.set(per, list);
    }
    return [...byPeriod.entries()].map(([periodo, poliza_movements]) => ({ periodo, poliza_movements }));
  }
  if (rpcErr && !isMissingSummaryRpc(rpcErr)) {
    throw new Error(rpcErr.message || 'Error al consultar tendencia mensual.');
  }

  const rawMovs = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('cargo, abono, polizas!inner(company_id, ejercicio, periodo), accounts!inner(type, code, sat_group_code)')
      .eq('polizas.company_id', companyId)
      .eq('polizas.ejercicio', ejercicio)
      .gte('polizas.periodo', 1)
      .lte('polizas.periodo', 12)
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
  return [...byPeriod.entries()].map(([periodo, poliza_movements]) => ({ periodo, poliza_movements }));
}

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
