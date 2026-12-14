import type { Poliza } from '../../shared/types';
import { db } from '../connection';
import { upsertBankClosureBalanceSqlite } from './bank-reconciliation-helpers';
import { ensureDespachoRbacTables } from './workspace-members.repo';

export type OwnedEntityTable =
  | 'accounts'
  | 'bank_statement_lines'
  | 'cfdi_documents'
  | 'fixed_assets'
  | 'polizas'
  | 'third_parties';

export function getEntityCompanyIdRepo(table: OwnedEntityTable, id: string): string | null {
  const row = db.query(`SELECT company_id FROM ${table} WHERE id = ?`).get(id) as { company_id?: string } | null;
  return row?.company_id ?? null;
}

export function listDistinctCfdiCompanyIdsRepo(cfdiIds: readonly string[]): string[] {
  if (cfdiIds.length === 0) return [];
  const placeholders = cfdiIds.map(() => '?').join(', ');
  const rows = db
    .query<{ company_id: string }, string[]>(`SELECT DISTINCT company_id FROM cfdi_documents WHERE id IN (${placeholders})`)
    .all(...cfdiIds);
  return rows.map((r) => r.company_id);
}

export function getCompanyOwnerUserIdRepo(companyId: string): string | null {
  const row = db.query('SELECT user_id FROM companies WHERE id = ?').get(companyId) as { user_id: string | null } | null;
  return row ? row.user_id : null;
}

export function hasReadOnlyClientOnlyMembershipRepo(uid: string, cleanEmail: string): boolean {
  if (!uid && !cleanEmail) return false;
  ensureDespachoRbacTables(db);
  const ownsCompany = uid ? Boolean(db.query('SELECT 1 FROM companies WHERE user_id = ? LIMIT 1').get(uid)) : false;
  if (ownsCompany) return false;
  const memberships = db
    .query<{ role: string }, [string, string, string, string]>(
      "SELECT role FROM workspace_members WHERE status = 'ACTIVO' AND ((? <> '' AND user_id = ?) OR (user_id IS NULL AND ? <> '' AND lower(email) = ?))"
    )
    .all(uid, uid, cleanEmail, cleanEmail);
  return memberships.length > 0 && memberships.every((m) => m.role === 'CLIENTE_LECTURA');
}

export function upsertBankClosureBalanceRepo(
  companyId: string,
  accountId: string,
  year: number,
  period: number,
  saldo: number | null
): void {
  upsertBankClosureBalanceSqlite(db, companyId, accountId, year, period, saldo);
}

export function enrichSqlitePolizaBankFieldsRepo(polizas: Poliza[]): Poliza[] {
  if (polizas.length === 0) return polizas;
  const polizaIds = polizas.map((p) => p.id);
  const placeholders = polizaIds.map(() => '?').join(',');
  type BankMovRow = {
    id: string;
    payment_method_sat?: string | null;
    bank_code_ori?: string | null;
    account_ori?: string | null;
    bank_code_dest?: string | null;
    account_dest?: string | null;
    beneficiary_name?: string | null;
    beneficiary_rfc?: string | null;
    cheque_num?: string | null;
  };
  let rows: BankMovRow[] = [];
  try {
    rows = db
      .query<BankMovRow, string[]>(
        `SELECT id, payment_method_sat, bank_code_ori, account_ori, bank_code_dest, account_dest, beneficiary_name, beneficiary_rfc, cheque_num
         FROM poliza_movements WHERE poliza_id IN (${placeholders})`
      )
      .all(...polizaIds);
  } catch {
    return polizas;
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return polizas.map((p) => ({
    ...p,
    movements: p.movements.map((m) => {
      const ex = byId.get(m.id);
      if (!ex) return m;
      return {
        ...m,
        paymentMethodSat: ex.payment_method_sat ?? m.paymentMethodSat,
        bankCodeOri: ex.bank_code_ori ?? m.bankCodeOri,
        accountOri: ex.account_ori ?? m.accountOri,
        bankCodeDest: ex.bank_code_dest ?? m.bankCodeDest,
        accountDest: ex.account_dest ?? m.accountDest,
        beneficiaryName: ex.beneficiary_name ?? m.beneficiaryName,
        beneficiaryRfc: ex.beneficiary_rfc ?? m.beneficiaryRfc,
        chequeNum: ex.cheque_num ?? m.chequeNum
      };
    })
  }));
}
