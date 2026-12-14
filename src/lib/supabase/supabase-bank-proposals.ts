import { getRequiredSupabase } from '../supabase';
import { findManyToOneBankMatches } from '../../shared/engine/bank-n1-matcher';
import type { BankN1MatchRecord, BankN1ProposeResponse } from '../../shared/types/bank-n1.types';
import { supabaseBank } from './supabase-bank';
import { fetchAllMatchedMovementIdsAcrossPeriods } from './supabase-bank-validation';
import { fetchAllRows } from './supabase-pagination';

function mapSupabaseMatch(r: Record<string, unknown>): BankN1MatchRecord {
  return {
    id: String(r.id),
    companyId: String(r.company_id),
    bankLineId: String(r.bank_line_id),
    movementId: String(r.movement_id),
    polizaId: String(r.poliza_id),
    matchedAmount: Number(r.matched_amount || 0),
    createdAt: String(r.created_at || '')
  };
}

export async function fetchMatches(companyId: string): Promise<BankN1MatchRecord[]> {
  const rows = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('bank_statement_matches')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  return rows.map((r) => mapSupabaseMatch(r as Record<string, unknown>));
}

export async function proposeBankN1Matches(
  companyId: string,
  accountId: string,
  year?: number,
  period?: number,
  maxGroupSize = 5,
  toleranceCents = 5
): Promise<BankN1ProposeResponse> {
  const [recon, matches, allMatchedMovIds] = await Promise.all([
    supabaseBank.getBankReconciliation(companyId, accountId, year, period),
    fetchMatches(companyId),
    fetchAllMatchedMovementIdsAcrossPeriods(companyId)
  ]);
  const books = recon.bookMovements.map((b) => ({
    ...b,
    isMatched: b.isMatched || allMatchedMovIds.has(b.movementId)
  }));
  const proposals = findManyToOneBankMatches(recon.statementLines, books, maxGroupSize, toleranceCents);
  return { proposals, matches };
}
