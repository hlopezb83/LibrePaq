import type { SupabaseClient } from '@supabase/supabase-js';
import {
  backupAnnualTax, backupBranding, backupClosure, backupInventory, backupPayroll, backupPolizaCfdi
} from '../../shared/accounting-rows';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import type { ExportedOptionalBackupTables } from '../../shared/backup-tables';
import { fetchOptionalTableRows } from './supabase-backup-tables';

export async function exportOptionalBackupTables(
  client: SupabaseClient,
  companyId: string
): Promise<ExportedOptionalBackupTables> {
  const [rawRules, rawSnapshots, rawInventory, rawMatches, rawPayroll, rawPolizaCfdis, rawClosures, rawBranding] =
    await Promise.all([
      fetchOptionalTableRows(client, 'accounting_rules', companyId),
      fetchOptionalTableRows(client, 'annual_tax_snapshots', companyId),
      fetchOptionalTableRows(client, 'inventory_periods', companyId),
      fetchOptionalTableRows(client, 'bank_statement_matches', companyId),
      fetchOptionalTableRows(client, 'payroll_period_settings', companyId, ['ejercicio', 'periodo']),
      fetchOptionalTableRows(client, 'poliza_cfdis', companyId),
      fetchOptionalTableRows(client, 'bank_reconciliation_closures', companyId, ['ejercicio', 'periodo']),
      fetchOptionalTableRows(client, 'despacho_deliverable_branding', companyId)
    ]);

  const accountingRules: AccountingRuleRecord[] = rawRules.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    name: String(r.name ?? ''),
    matchRfc: r.match_rfc ? String(r.match_rfc) : null,
    matchClaveProdServ: r.match_clave_prod_serv ? String(r.match_clave_prod_serv) : null,
    matchUsoCfdi: r.match_uso_cfdi ? String(r.match_uso_cfdi) : null,
    direction: r.direction === 'ANY' ? 'ANY' : r.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO',
    isActive: r.is_active !== false,
    matchKeyword: r.match_keyword ? String(r.match_keyword) : null,
    operationAccountCode: String(r.operation_account_code ?? ''),
    counterAccountCode: r.counter_account_code ? String(r.counter_account_code) : null,
    deductiblePct: Number(r.deductible_pct ?? 100),
    priority: Number(r.priority ?? 10),
    autoLearned: Boolean(r.auto_learned),
    createdAt: String(r.created_at ?? new Date().toISOString()),
    updatedAt: String(r.updated_at ?? new Date().toISOString())
  }));

  const annualTaxSnapshots = rawSnapshots.map(r => backupAnnualTax(r, companyId));
  const inventoryPeriods = rawInventory.map(r => backupInventory(r, companyId, 0));

  const bankStatementMatches: BankN1MatchRecord[] = rawMatches.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    bankLineId: String(r.bank_line_id),
    movementId: String(r.movement_id),
    polizaId: String(r.poliza_id ?? ''),
    ...(r.match_type === 'MANUAL' || r.match_type === 'AUTO' ? { matchType: r.match_type } : {}),
    matchedAmount: Number(r.matched_amount ?? 0),
    createdAt: String(r.created_at ?? new Date().toISOString())
  }));
  const payrollPeriodSettings = rawPayroll.map(r => backupPayroll(r, companyId));
  const polizaCfdis = rawPolizaCfdis.map(r => backupPolizaCfdi(r, companyId));
  const bankReconciliationClosures = rawClosures.map(r => backupClosure(r, companyId));
  const deliverableBranding = rawBranding.map(r => backupBranding(r, companyId));

  return {
    accountingRules,
    annualTaxSnapshots,
    inventoryPeriods,
    bankStatementMatches,
    payrollPeriodSettings,
    polizaCfdis,
    bankReconciliationClosures,
    deliverableBranding
  };
}
