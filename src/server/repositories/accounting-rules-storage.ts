import { db } from '../connection';
import { ensureDatabaseSchemaOnce, type SqliteDdlTarget } from '../db-ddl';
import type { AccountingRuleDirection, AccountingRuleRecord } from '../../shared/types/accounting-rules.types';

export interface AccountingRuleDbRow {
  id: string;
  company_id: string;
  name: string;
  match_rfc: string | null;
  match_clave_prod_serv: string | null;
  match_uso_cfdi: string | null;
  direction: string;
  operation_account_code: string;
  counter_account_code: string | null;
  deductible_pct: number;
  priority: number;
  auto_learned: number;
  created_at: string;
  updated_at: string;
}

export function ensureAccountingRulesTable(database: SqliteDdlTarget = db): void {
  ensureDatabaseSchemaOnce(database);
}

export function mapAccountingRuleRow(row: AccountingRuleDbRow): AccountingRuleRecord {
  const dir: AccountingRuleDirection =
    row.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO';
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    matchRfc: row.match_rfc ?? null,
    matchClaveProdServ: row.match_clave_prod_serv ?? null,
    matchUsoCfdi: row.match_uso_cfdi ?? null,
    direction: dir,
    operationAccountCode: row.operation_account_code,
    counterAccountCode: row.counter_account_code ?? null,
    deductiblePct: Number(row.deductible_pct ?? 100),
    priority: Number(row.priority ?? 10),
    autoLearned: Boolean(row.auto_learned),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function listAccountingRulesRepo(
  companyId: string,
  opts: { includeInactive?: boolean } = {}
): AccountingRuleRecord[] {
  ensureAccountingRulesTable(db);
  const rows = db
    .query<AccountingRuleDbRow, [string]>(
      `SELECT * FROM accounting_rules
       WHERE company_id = ?${opts.includeInactive ? '' : ' AND is_active = 1'}
       ORDER BY priority ASC, updated_at DESC`
    )
    .all(companyId);
  return rows.map(mapAccountingRuleRow);
}
