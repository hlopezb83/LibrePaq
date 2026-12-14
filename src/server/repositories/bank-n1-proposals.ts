import { db } from '../connection';
import { findManyToOneBankMatches } from '../../shared/engine/bank-n1-matcher';
import type { BankN1ProposeResponse } from '../../shared/types/bank-n1.types';
import { getBankReconciliation } from './bank-reconciliation-read';
import { getCompanyById } from './companies.repo';
import { collectAllMatchedMovementIdsSqlite } from './bank-reconciliation-helpers';
import { type BankN1MatchDbRow, ensureBankN1MatchesTable, listBankN1MatchesRepo } from './bank-n1-history';

export function proposeManyToOneMatchesRepo(
  companyId: string,
  accountId: string,
  year?: number,
  period?: number,
  maxGroupSize = 5,
  toleranceCents = 5,
  actor?: { userId?: string | null; userEmail?: string | null }
): BankN1ProposeResponse | null {
  ensureBankN1MatchesTable(db);
  const company = getCompanyById(companyId, actor?.userId, actor?.userEmail);
  if (!company) return null;

  const effectiveYear = year || company.currentYear;
  const effectivePeriod = period || company.currentPeriod;
  const recon = getBankReconciliation(companyId, accountId, effectiveYear, effectivePeriod);
  if (!recon) return null;

  const activeRows = db
    .query<BankN1MatchDbRow, [string]>(`
      SELECT m.*
      FROM bank_statement_matches m
      INNER JOIN bank_statement_lines b ON b.id = m.bank_line_id
      WHERE m.company_id = ? AND b.matched_movement_id IS NOT NULL
    `)
    .all(companyId);

  const matches = listBankN1MatchesRepo(companyId);
  const globallyMatchedMovIds = collectAllMatchedMovementIdsSqlite(db, companyId);
  const matchedLineMap = new Map<string, string>();
  const matchedMovSet = new Set<string>(globallyMatchedMovIds);
  for (const r of activeRows) {
    if (!matchedLineMap.has(r.bank_line_id)) {
      matchedLineMap.set(r.bank_line_id, r.movement_id);
    }
    matchedMovSet.add(r.movement_id);
  }

  const statementLines = recon.statementLines.map((l) => ({
    ...l,
    matchedMovementId: l.matchedMovementId ?? matchedLineMap.get(l.id) ?? null
  }));
  const bookMovements = recon.bookMovements.map((bm) => ({
    ...bm,
    isMatched: bm.isMatched || matchedMovSet.has(bm.movementId)
  }));

  const proposals = findManyToOneBankMatches(
    statementLines,
    bookMovements,
    maxGroupSize,
    toleranceCents
  );

  return { proposals, matches };
}
