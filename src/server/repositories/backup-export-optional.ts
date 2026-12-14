import { db } from '../connection';
import { computeCostOfSales } from '../../shared/engine/cost-of-sales.engine';
import type { AccountingRuleDirection, AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import type { InventoryMethod, InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import { computePurchasesFromTrialBalance } from './inventory.repo';
import { sqliteTableExists, type SqliteExtendedBackupBundle } from './backup-restore-helpers.repo';

export function exportOptionalSqliteBackupTables(companyId: string): {
  accountingRules: AccountingRuleRecord[];
  annualTaxSnapshots: AnnualTaxInputs[];
  inventoryPeriods: InventoryPeriodRecord[];
  bankStatementMatches: BankN1MatchRecord[];
  payrollPeriodSettings: NonNullable<SqliteExtendedBackupBundle['payrollPeriodSettings']>;
  polizaCfdis: NonNullable<SqliteExtendedBackupBundle['polizaCfdis']>;
  bankReconciliationClosures: NonNullable<SqliteExtendedBackupBundle['bankReconciliationClosures']>;
  deliverableBranding: NonNullable<SqliteExtendedBackupBundle['deliverableBranding']>;
} {
  const accountingRules: AccountingRuleRecord[] = sqliteTableExists('accounting_rules')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM accounting_rules WHERE company_id = ? ORDER BY priority DESC, id ASC').all(companyId)).map((r) => ({
        id: String(r.id), companyId: String(r.company_id), name: String(r.name ?? ''),
        matchRfc: r.match_rfc ? String(r.match_rfc) : null,
        matchClaveProdServ: r.match_clave_prod_serv ? String(r.match_clave_prod_serv) : null,
        matchUsoCfdi: r.match_uso_cfdi ? String(r.match_uso_cfdi) : null,
        direction: (r.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO') as AccountingRuleDirection,
        operationAccountCode: String(r.operation_account_code ?? ''),
        counterAccountCode: r.counter_account_code ? String(r.counter_account_code) : null,
        deductiblePct: Number(r.deductible_pct ?? 100), priority: Number(r.priority ?? 10),
        autoLearned: Boolean(r.auto_learned), createdAt: String(r.created_at ?? ''), updatedAt: String(r.updated_at ?? '')
      }))
    : [];

  const annualTaxSnapshots: AnnualTaxInputs[] = sqliteTableExists('annual_tax_snapshots')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM annual_tax_snapshots WHERE company_id = ? ORDER BY ejercicio ASC').all(companyId)).map((r) => ({
        companyId: String(r.company_id), ejercicio: Number(r.ejercicio),
        inpcCierreAnterior: Number(r.inpc_cierre_anterior ?? 139.38), inpcCierreActual: Number(r.inpc_cierre_actual ?? 145.4),
        cucaInicial: Number(r.cuca_inicial ?? 0), aportacionesCapital: Number(r.aportaciones_capital ?? 0),
        reduccionesCapital: Number(r.reducciones_capital ?? 0), cufinInicial: Number(r.cufin_inicial ?? 0),
        dividendosPagados: Number(r.dividendos_pagados ?? 0), ptuPagadaAnterior: Number(r.ptu_pagada_anterior ?? 0),
        noDeduciblesManual: Number(r.no_deducibles_manual ?? 0), deduccionesPersonales: Number(r.deducciones_personales ?? 0),
        updatedAt: r.updated_at ? String(r.updated_at) : undefined
      }))
    : [];

  const inventoryPeriods: InventoryPeriodRecord[] = sqliteTableExists('inventory_periods')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM inventory_periods WHERE company_id = ? ORDER BY ejercicio ASC, periodo ASC').all(companyId)).map((r) => {
        const ejercicio = Number(r.ejercicio), periodo = Number(r.periodo);
        const initialInventory = Number(r.initial_inventory ?? 0);
        const purchasesOverride = r.purchases_override !== null && r.purchases_override !== undefined ? Number(r.purchases_override) : null;
        const purchasesFromBalance = computePurchasesFromTrialBalance(companyId, ejercicio, periodo);
        const effectivePurchases = purchasesOverride !== null ? purchasesOverride : purchasesFromBalance;
        const finalInventory = Number(r.final_inventory ?? 0);
        const computed = computeCostOfSales({ initialInventory, purchasesPeriod: effectivePurchases, finalInventory });
        const method: InventoryMethod = r.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO';
        return {
          id: String(r.id), companyId: String(r.company_id), ejercicio, periodo,
          initialInventory: computed.initialInventory, purchasesFromBalance, purchasesOverride,
          effectivePurchases: computed.purchasesPeriod, finalInventory: computed.finalInventory,
          costOfSales: computed.costOfSales, method, polizaId: r.poliza_id ? String(r.poliza_id) : null,
          updatedAt: r.updated_at ? String(r.updated_at) : undefined
        };
      })
    : [];

  const bankStatementMatches: BankN1MatchRecord[] = sqliteTableExists('bank_statement_matches')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM bank_statement_matches WHERE company_id = ? ORDER BY created_at DESC, id ASC').all(companyId)).map((r) => ({
        id: String(r.id), companyId: String(r.company_id), bankLineId: String(r.bank_line_id),
        movementId: String(r.movement_id), polizaId: String(r.poliza_id ?? ''),
        matchedAmount: Number(r.matched_amount ?? 0), createdAt: String(r.created_at ?? '')
      }))
    : [];

  const payrollPeriodSettings = sqliteTableExists('payroll_period_settings')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM payroll_period_settings WHERE company_id = ? ORDER BY ejercicio ASC, periodo ASC').all(companyId)).map((r) => ({
        companyId: String(r.company_id), ejercicio: Number(r.ejercicio), periodo: Number(r.periodo),
        stateCode: String(r.state_code ?? 'CMX'), isnRate: Number(r.isn_rate ?? 4.0),
        imssPatronal: Number(r.imss_patronal ?? 0), rcv: Number(r.rcv ?? 0),
        infonavit: Number(r.infonavit ?? 0), updatedAt: r.updated_at ? String(r.updated_at) : undefined
      }))
    : [];

  const polizaCfdis = sqliteTableExists('poliza_cfdis')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM poliza_cfdis WHERE company_id = ? ORDER BY id ASC').all(companyId)).map((r) => ({
        id: String(r.id), companyId: String(r.company_id), polizaId: String(r.poliza_id),
        cfdiUuid: String(r.cfdi_uuid), createdAt: r.created_at ? String(r.created_at) : undefined
      }))
    : [];

  const bankReconciliationClosures = sqliteTableExists('bank_reconciliation_closures')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM bank_reconciliation_closures WHERE company_id = ? ORDER BY ejercicio ASC, periodo ASC').all(companyId)).map((r) => ({
        id: String(r.id), companyId: String(r.company_id), accountId: String(r.account_id),
        ejercicio: Number(r.ejercicio), periodo: Number(r.periodo),
        saldoBancoCierre: Number(r.saldo_banco_cierre ?? 0), updatedAt: r.updated_at ? String(r.updated_at) : undefined
      }))
    : [];

  const deliverableBranding = sqliteTableExists('despacho_deliverable_branding')
    ? (db.query<Record<string, unknown>, [string]>('SELECT * FROM despacho_deliverable_branding WHERE company_id = ? ORDER BY id ASC').all(companyId)).map((r) => ({
        id: String(r.id), scopeKey: String(r.scope_key ?? `comp_${companyId}`),
        companyId: r.company_id ? String(r.company_id) : companyId,
        organizationId: r.organization_id ? String(r.organization_id) : null,
        firmName: String(r.firm_name ?? ''), preparerName: String(r.preparer_name ?? 'Auxiliar Contable'),
        auditorName: String(r.auditor_name ?? ''), auditorCedula: String(r.auditor_cedula ?? ''),
        legalRepName: String(r.legal_rep_name ?? ''), legalRepTitle: String(r.legal_rep_title ?? 'Representante Legal'),
        issuanceCity: String(r.issuance_city ?? 'Ciudad de México'),
        logoDataUrl: r.logo_data_url ? String(r.logo_data_url) : null,
        notesText: String(r.notes_text ?? ''), updatedAt: r.updated_at ? String(r.updated_at) : undefined
      }))
    : [];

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
