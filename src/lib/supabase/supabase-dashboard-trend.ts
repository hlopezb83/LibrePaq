import { getRequiredSupabase } from '../supabase';
import { type DashboardTrendPolizaInput } from '../../shared/engine/dashboard.engine';
import { fetchAllRows } from './supabase-pagination';
import { isMissingSummaryRpc, fetchRpcPaginated, POLIZAS_EN_SALDOS } from './supabase-movement-summary';

interface MonthlyTrendRpcRow {
  periodo: number;
  account_type: string;
  account_code: string | null;
  sat_group_code: string | null;
  cargo: number | string | null;
  abono: number | string | null;
}

export async function fetchMonthlyTrendPolizas(
  companyId: string,
  ejercicio: number
): Promise<DashboardTrendPolizaInput[]> {
  const { data: rpcRows, error: rpcErr } = await fetchRpcPaginated<MonthlyTrendRpcRow>(() =>
    getRequiredSupabase().rpc('get_company_monthly_trend_rpc', {
      p_company_id: companyId,
      p_ejercicio: ejercicio
    })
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

  const tMovs = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('cargo, abono, polizas!inner(company_id, ejercicio, periodo), accounts!inner(type, code, sat_group_code)')
      .eq('polizas.company_id', companyId)
      .or(POLIZAS_EN_SALDOS, { referencedTable: 'polizas' })
      .eq('polizas.ejercicio', ejercicio)
      .gte('polizas.periodo', 1)
      .lte('polizas.periodo', 12)
      .in('accounts.type', ['INGRESOS', 'COSTOS', 'GASTOS'])
      .order('id', { ascending: true })
      .range(from, to)
  );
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
