import { monitorSummaries } from './query-contracts';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  accumulateCompanyCfdisForMonitor,
  parseValidMonitorCalendarDate,
  type MonitorCfdiAccumulated
} from '../../shared/engine/despacho-monitor-cfdi.helper';
import type { Company } from '../../shared/types';

export {
  accumulateCompanyCfdisForMonitor,
  parseValidMonitorCalendarDate,
  type MonitorCfdiAccumulated
};

export interface RpcMonitorSummaryRow {
  company_id: string;
  pending_cfdis_count: number;
  month_cfdis_count: number;
  efos_alerts_count: number;
  pending_bank_lines_count: number;
  period_locked: boolean;
  has_saved_tax_params: boolean;
  fiel_valid_to: string | null;
  has_fiel: boolean;
}

export async function fetchRpcMonitorSummaryByPeriod(
  client: SupabaseClient,
  companies: readonly Company[]
): Promise<{ rpcMap: Map<string, RpcMonitorSummaryRow>; allRpcSucceeded: boolean }> {
  const periodGroups = new Map<string, { year: number; period: number; companyIds: Set<string> }>();
  for (const c of companies) {
    const year = c.currentYear || 2026;
    const period = c.currentPeriod || 10;
    const key = `${year}:${period}`;
    const group = periodGroups.get(key) ?? { year, period, companyIds: new Set<string>() };
    group.companyIds.add(c.id);
    periodGroups.set(key, group);
  }

  const rpcMap = new Map<string, RpcMonitorSummaryRow>();
  let allRpcSucceeded = true;

  await Promise.all(
    Array.from(periodGroups.values()).map(async (group) => {
      const res = await client.rpc('get_despacho_monitor_summary', {
        p_ejercicio: group.year,
        p_periodo: group.period
      });
      if (res.error || !Array.isArray(res.data)) {
        allRpcSucceeded = false;
        return;
      }
      const parsed = monitorSummaries.safeParse(res.data);
      if (!parsed.success) { allRpcSucceeded = false; return; }
      for (const row of parsed.data) {
        const cid = String(row.company_id);
        if (group.companyIds.has(cid)) {
          rpcMap.set(cid, row);
        }
      }
    })
  );

  return { rpcMap, allRpcSucceeded };
}
