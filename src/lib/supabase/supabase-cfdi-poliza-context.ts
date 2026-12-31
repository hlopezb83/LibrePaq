import { usesReview } from '../bank-review';
import { lockStates, thirdParties as thirdPartyRows } from './query-contracts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { getTodayLocalIso, parseCalendarDate } from '../../shared/date-utils';
import type { AccountWithBalance, CfdiDocument, Efos69BStatus, ThirdPartyRecord } from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { fetchRelatedCfdiOverrides } from './supabase-cfdi-mappers';
import { fetchCompanyAccountsFromDb } from './supabase-mappers';
import { mapThirdPartyRowToEntry, resolveThirdPartyFromCandidates, type ThirdPartyBatchEntry } from './supabase-cfdi-poliza-helpers';
import { fetchAllRows } from './supabase-pagination';

export interface AutoPolizaClientOptions {
  operationAccountCode?: string;
  counterAccountCode?: string;
  deductiblePct?: number;
  allowEfos69B?: boolean;
  allowOverAppliedCredit?: boolean;
  groupingMode?: BatchPolizaGroupingMode;
  businessSegmentId?: string | null;
}

export function normalizeMexicoAccountingDate(rawDate: string | null | undefined): string {
  const clean = (rawDate ?? '').trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(clean)) {
    const parsed = new Date(clean);
    if (!Number.isNaN(parsed.getTime())) return getTodayLocalIso(parsed);
  }
  return parseCalendarDate(clean).isoDate;
}

export interface AutoPolizaBatchContext {
  reviewScope?: { company: string; active: boolean };
  accounts?: AccountWithBalance[];
  rules?: AccountingRuleRecord[];
  thirdParties?: Map<
    string,
    {
      rol?: ThirdPartyRecord['rol'];
      cuentaOperacionCode: string;
      cuentaContrapartidaCode: string;
      estatus69B?: Efos69BStatus;
    }
  >;
  thirdPartiesByRfc?: Map<string, ThirdPartyBatchEntry[]>;
  periodLocks?: Map<string, boolean>;
  prefetchedCfdisById?: Map<string, CfdiDocument>;
  sat69bByRfc?: Map<string, string | null>;
  relatedCfdiOverrides?: Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>;
}

export function resolveBatchContextThirdParty(
  batchContext: AutoPolizaBatchContext | undefined,
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): ThirdPartyBatchEntry | null {
  if (!batchContext) return null;
  const rfc = (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc).trim().toUpperCase();
  if (!rfc) return null;
  const list = batchContext.thirdPartiesByRfc?.get(rfc);
  if (list && list.length > 0) {
    return resolveThirdPartyFromCandidates(list, cfdi);
  }
  return batchContext.thirdParties?.get(rfc) ?? null;
}

/**
 * Precarga catálogos (cuentas, reglas, terceros y candados) una sola vez
 * para evitar refetches por cada CFDI durante contabilización masiva.
 */
export async function preloadAutoPolizaBatchContext(
  companyId: string,
  clientOverride?: SupabaseClient
): Promise<AutoPolizaBatchContext> {
  const client = clientOverride ?? supabase;
  if (!client || !companyId) return {};

  const [accounts, rules, tpRows, lockRes, active] = await Promise.all([
    fetchCompanyAccountsFromDb(companyId, clientOverride),
    supabaseAccountingRules.listAccountingRules(companyId, clientOverride),
    fetchAllRows(async (from, to) =>
      client
        .from('third_parties')
        .select('rfc, nombre, id_fiscal, rol, cuenta_operacion_code, cuenta_contrapartida_code, estatus_69b')
        .eq('company_id', companyId)
        .order('rfc', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    ),
    client
      .from('period_locks')
      .select('ejercicio, periodo, is_locked')
      .eq('company_id', companyId),
    usesReview(companyId)
  ]);

  const thirdParties: NonNullable<AutoPolizaBatchContext['thirdParties']> = new Map();
  const thirdPartiesByRfc = new Map<string, ThirdPartyBatchEntry[]>();
  for (const row of thirdPartyRows.parse(tpRows)) {
    const rfc = String(row.rfc || '').trim().toUpperCase();
    if (!rfc) continue;
    const entry = mapThirdPartyRowToEntry(row);
    const list = thirdPartiesByRfc.get(rfc) ?? [];
    list.push(entry);
    thirdPartiesByRfc.set(rfc, list);
    if (rfc !== 'XEXX010101000' || list.length === 1) {
      thirdParties.set(rfc, entry);
    }
  }

  const periodLocks = new Map<string, boolean>();
  for (const l of lockStates.parse(lockRes.data || [])) {
    periodLocks.set(`${l.ejercicio}-${l.periodo}`, Boolean(l.is_locked));
  }

  return { accounts, rules, thirdParties, thirdPartiesByRfc, periodLocks, reviewScope: { company: companyId, active } };
}
