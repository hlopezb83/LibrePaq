import type { Database } from 'bun:sqlite';
import { db } from '../connection';
import { ensureDatabaseSchemaOnce } from '../db-ddl';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';

export interface BankN1MatchDbRow {
  id: string;
  company_id: string;
  bank_line_id: string;
  movement_id: string;
  poliza_id: string;
  matched_amount: number;
  created_at: string;
}

function mapMatchRow(r: BankN1MatchDbRow): BankN1MatchRecord {
  return {
    id: r.id,
    companyId: r.company_id,
    bankLineId: r.bank_line_id,
    movementId: r.movement_id,
    polizaId: r.poliza_id,
    matchedAmount: Number(r.matched_amount),
    createdAt: r.created_at
  };
}

export function ensureBankN1MatchesTable(database: Database = db): void {
  ensureDatabaseSchemaOnce(database);
}

export function listBankN1MatchesRepo(companyId: string, bankLineId?: string): BankN1MatchRecord[] {
  ensureBankN1MatchesTable(db);
  const sql = bankLineId
    ? 'SELECT * FROM bank_statement_matches WHERE company_id = ? AND bank_line_id = ? ORDER BY created_at DESC, id ASC'
    : 'SELECT * FROM bank_statement_matches WHERE company_id = ? ORDER BY created_at DESC, id ASC';
  const rows = bankLineId ? db.query<BankN1MatchDbRow, [string, string]>(sql).all(companyId, bankLineId)
    : db.query<BankN1MatchDbRow, [string]>(sql).all(companyId);
  return rows.map(mapMatchRow);
}
