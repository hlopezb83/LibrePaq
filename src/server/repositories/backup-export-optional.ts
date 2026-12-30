import { db } from '../connection';
import type { BackupExtraTables, ExportedOptionalBackupTables, OPTIONAL_BACKUP_TABLES } from '../../shared/backup-tables';
import {
  backupAnnualTax, backupBranding, backupClosure, backupInventory, backupLoss, backupPayroll,
  backupPolizaCfdi, backupSegment, backupTemplate, mapCustomInpcRow
} from '../../shared/accounting-rows';
import { computePurchasesFromTrialBalance } from './inventory.repo';
import { sqliteTableExists } from './backup-restore-guards';

const orderBy = {
  accounting_rules: 'priority DESC, id ASC',
  annual_tax_snapshots: 'ejercicio ASC',
  inventory_periods: 'ejercicio ASC, periodo ASC',
  bank_statement_matches: 'created_at DESC, id ASC',
  payroll_period_settings: 'ejercicio ASC, periodo ASC',
  poliza_cfdis: 'id ASC',
  bank_reconciliation_closures: 'ejercicio ASC, periodo ASC',
  despacho_deliverable_branding: 'id ASC',
  business_segments: 'code ASC',
  poliza_templates: 'name ASC',
  custom_inpc_entries: 'year ASC, month ASC',
  fiscal_loss_carryforwards: 'loss_year ASC'
} satisfies Record<typeof OPTIONAL_BACKUP_TABLES[number], string>;

export function exportOptionalSqliteBackupTables(companyId: string): ExportedOptionalBackupTables & BackupExtraTables {
  function rows(table: keyof typeof orderBy) {
    if (!sqliteTableExists(table)) return [];
    const sql = `SELECT * FROM ${table} WHERE company_id = ? ORDER BY ${orderBy[table]}`;
    return db.query<Record<string, unknown>, [string]>(sql).all(companyId);
  }

  return {
    accountingRules: rows('accounting_rules').map(r => ({
      id: String(r.id),
      companyId: String(r.company_id),
      name: String(r.name ?? ''),
      matchRfc: r.match_rfc ? String(r.match_rfc) : null,
      matchClaveProdServ: r.match_clave_prod_serv ? String(r.match_clave_prod_serv) : null,
      matchUsoCfdi: r.match_uso_cfdi ? String(r.match_uso_cfdi) : null,
      direction: r.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO',
      operationAccountCode: String(r.operation_account_code ?? ''),
      counterAccountCode: r.counter_account_code ? String(r.counter_account_code) : null,
      deductiblePct: Number(r.deductible_pct ?? 100),
      priority: Number(r.priority ?? 10),
      autoLearned: Boolean(r.auto_learned),
      createdAt: String(r.created_at ?? ''),
      updatedAt: String(r.updated_at ?? '')
    })),
    annualTaxSnapshots: rows('annual_tax_snapshots').map(r => backupAnnualTax(r, companyId)),
    inventoryPeriods: rows('inventory_periods').map(r => {
      const purchases = computePurchasesFromTrialBalance(companyId, Number(r.ejercicio), Number(r.periodo));
      return backupInventory(r, companyId, purchases);
    }),
    bankStatementMatches: rows('bank_statement_matches').map(r => ({
      id: String(r.id),
      companyId: String(r.company_id),
      bankLineId: String(r.bank_line_id),
      movementId: String(r.movement_id),
      polizaId: String(r.poliza_id ?? ''),
      matchedAmount: Number(r.matched_amount ?? 0),
      createdAt: String(r.created_at ?? '')
    })),
    payrollPeriodSettings: rows('payroll_period_settings').map(r => backupPayroll(r, companyId)),
    polizaCfdis: rows('poliza_cfdis').map(r => backupPolizaCfdi(r, companyId)),
    bankReconciliationClosures: rows('bank_reconciliation_closures').map(r => backupClosure(r, companyId)),
    deliverableBranding: rows('despacho_deliverable_branding').map(r => backupBranding(r, companyId)),
    businessSegments: rows('business_segments').map(r => backupSegment(r, companyId, Boolean(r.is_active))),
    polizaTemplates: rows('poliza_templates').map(r => backupTemplate(r, companyId, Boolean(r.is_active))),
    customInpcEntries: rows('custom_inpc_entries').map(mapCustomInpcRow),
    fiscalLossCarryforwards: rows('fiscal_loss_carryforwards').map(r => backupLoss(r, companyId))
  };
}
