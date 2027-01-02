import { readDbAmount, readRows, readRowId } from './validated-rows';
import { getRequiredSupabase } from '../supabase';
import type { BankStatementLine, Poliza } from '../../shared/types';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import {
  buildBankReconciliationViewRows,
  deduplicateBankLinesByOccurrence
} from '../../shared/engine/bank-reconciliation-validation.engine';
import { fetchAllRows } from './supabase-pagination';
import { POLIZAS_EN_SALDOS } from './supabase-movement-summary';
import { mapSupabasePoliza } from './supabase-polizas-mappers';

export { buildBankReconciliationViewRows, deduplicateBankLinesByOccurrence };

export async function fetchPolizasUpToCutoffForBank(
  companyId: string,
  currentYear: number,
  currentPeriod: number,
  account: { id: string }
): Promise<Poliza[]> {
  const data = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('polizas')
      .select(
        'id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, origin, created_at, poliza_movements!inner(id, poliza_id, account_id, account_code, account_name, referencia, concepto, cargo, abono)'
      )
      .eq('company_id', companyId)
      .eq('poliza_movements.account_id', account.id)
      .lte('ejercicio', currentYear)
      .or(`ejercicio.lt.${currentYear},and(ejercicio.eq.${currentYear},periodo.lte.${currentPeriod})`)
      .or(POLIZAS_EN_SALDOS)
      .order('ejercicio', { ascending: false })
      .order('periodo', { ascending: false })
      .order('fecha', { ascending: false })
      .order('folio', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  return data.map((row) => {
    const rec = row as Record<string, unknown>;
    return mapSupabasePoliza(rec, rec.poliza_movements);
  });
}

export function mapBankStatementLine(
  l: Record<string, unknown>,
  fallbackAccountId: string
): BankStatementLine {
  return {
    id: String(l.id),
    companyId: String(l.company_id),
    accountId: String(l.account_id || fallbackAccountId),
    fecha: String(l.fecha),
    ejercicio: Number(l.ejercicio),
    periodo: Number(l.periodo),
    referencia: String(l.referencia || ''),
    descripcion: String(l.descripcion || ''),
    cargoBanco: Number(l.cargo_banco || 0),
    abonoBanco: Number(l.abono_banco || 0),
    matchedMovementId: l.matched_movement_id ? String(l.matched_movement_id) : null,
    matchedPolizaFolio: l.matched_poliza_folio ? String(l.matched_poliza_folio) : null
  };
}

/**
 * Consulta paginada a bank_statement_matches para marcar como conciliados TODOS los movement_id (1..N)
 * vinculados a líneas activas en cruces Varios-a-1, incluyendo su mapa por bank_line_id.
 */
export async function fetchActiveN1MatchedMap(
  companyId: string,
  activeStatementLineIds: ReadonlySet<string>,
  legacyLineIds = activeStatementLineIds
): Promise<{ matchedIds: Set<string>; byLineId: Map<string, string[]>; usdByLineId: Map<string, number> }> {
  const matchedIds = new Set<string>();
  const byLineId = new Map<string, string[]>();
  const usdCentsByLine = new Map<string, number>();
  if (activeStatementLineIds.size === 0) return { matchedIds, byLineId, usdByLineId: usdCentsByLine };
  const rows = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('bank_statement_matches')
      .select('bank_line_id, movement_id, usd_distribution_id, matched_amount')
      .eq('company_id', companyId)
      .order('id', { ascending: true })
      .range(from, to)
  );

  for (const row of readRows(rows, companyId)) {
    if (row.bank_line_id && row.movement_id && activeStatementLineIds.has(String(row.bank_line_id))) {
      const lineId = readRowId(row.bank_line_id);
      const movId = readRowId(row.movement_id);
      if (row.usd_distribution_id) {
        usdCentsByLine.set(lineId, (usdCentsByLine.get(lineId) ?? 0) + toCents(readDbAmount(row.matched_amount)));
      } else if (!legacyLineIds.has(lineId)) {
        continue;
      }
      matchedIds.add(movId);
      const list = byLineId.get(lineId) ?? [];
      list.push(movId);
      byLineId.set(lineId, list);
    }
  }
  return { matchedIds, byLineId, usdByLineId: new Map(Array.from(usdCentsByLine, ([id, cents]) => [id, fromCents(cents)])) };
}

/**
 * Impide asignar el mismo movimiento contable a múltiples líneas bancarias (1-a-1 o Varios-a-1).
 */
export async function assertMovementNotAlreadyMatched(
  companyId: string,
  movementId: string,
  targetLineId: string
): Promise<void> {
  const client = getRequiredSupabase();
  const { data: lineMatches, error: lineErr } = await client
    .from('bank_statement_lines')
    .select('id')
    .eq('company_id', companyId)
    .eq('matched_movement_id', movementId)
    .neq('id', targetLineId)
    .limit(1);
  if (lineErr) throw new Error(lineErr.message);
  if ((lineMatches ?? []).length > 0) {
    throw new Error('Este movimiento contable ya está conciliado con otra línea bancaria.');
  }

  const { data: n1Matches, error: n1Err } = await client
    .from('bank_statement_matches')
    .select('id, bank_line_id')
    .eq('company_id', companyId)
    .eq('movement_id', movementId)
    .neq('bank_line_id', targetLineId)
    .limit(1);
  if (n1Err) throw new Error(n1Err.message);
  if ((n1Matches ?? []).length > 0) {
    throw new Error('Este movimiento contable ya forma parte de un cruce bancario N-a-1.');
  }
}

export async function fetchBankClosureBalance(
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number
): Promise<number | null> {
  const { data, error } = await getRequiredSupabase()
    .from('bank_reconciliation_closures')
    .select('saldo_banco_cierre')
    .eq('company_id', companyId)
    .eq('account_id', accountId)
    .eq('ejercicio', ejercicio)
    .eq('periodo', periodo)
    .maybeSingle();
  if (error || !data || data.saldo_banco_cierre == null) return null;
  const n = Number(data.saldo_banco_cierre);
  return Number.isFinite(n) ? n : null;
}

export async function upsertBankClosureBalance(
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number,
  saldoBancoCierre: number
): Promise<void> {
  const { error } = await getRequiredSupabase()
    .from('bank_reconciliation_closures')
    .upsert(
      {
        id: `bclose_${companyId}_${accountId}_${ejercicio}_${periodo}`,
        company_id: companyId,
        account_id: accountId,
        ejercicio,
        periodo,
        saldo_banco_cierre: saldoBancoCierre,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'company_id,account_id,ejercicio,periodo' }
    );
  if (error) throw new Error(error.message);
}
