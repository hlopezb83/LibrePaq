import type { SupabaseClient } from '@supabase/supabase-js';
import { computeCostOfSales } from '../../shared/engine/cost-of-sales.engine';
import type { AccountingRuleDirection, AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import type { InventoryMethod, InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import { fetchOptionalTableRows, type BackupBankReconciliationClosure, type BackupDeliverableBranding, type BackupPayrollPeriodSetting, type BackupPolizaCfdi, type ExportedOptionalBackupTables } from './supabase-backup-optional-types';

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
    direction: r.direction === 'ANY' ? 'ANY' : (r.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO') as AccountingRuleDirection,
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

  const annualTaxSnapshots: AnnualTaxInputs[] = rawSnapshots.map((r) => ({
    companyId: String(r.company_id ?? companyId),
    ejercicio: Number(r.ejercicio),
    inpcCierreAnterior: Number(r.inpc_cierre_anterior ?? 139.38),
    inpcCierreActual: Number(r.inpc_cierre_actual ?? 145.4),
    cucaInicial: Number(r.cuca_inicial ?? 0),
    aportacionesCapital: Number(r.aportaciones_capital ?? 0),
    reduccionesCapital: Number(r.reducciones_capital ?? 0),
    cufinInicial: Number(r.cufin_inicial ?? 0),
    dividendosPagados: Number(r.dividendos_pagados ?? 0),
    ptuPagadaAnterior: Number(r.ptu_pagada_anterior ?? 0),
    noDeduciblesManual: Number(r.no_deducibles_manual ?? 0),
    deduccionesPersonales: Number(r.deducciones_personales ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  }));

  const inventoryPeriods: InventoryPeriodRecord[] = rawInventory.map((r) => {
    const initialInventory = Number(r.initial_inventory ?? 0);
    const purchasesOverride =
      r.purchases_override !== null && r.purchases_override !== undefined
        ? Number(r.purchases_override)
        : null;
    const finalInventory = Number(r.final_inventory ?? 0);
    const effectivePurchases = purchasesOverride ?? 0;
    const computed = computeCostOfSales({ initialInventory, purchasesPeriod: effectivePurchases, finalInventory });
    const method: InventoryMethod = r.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO';
    return {
      id: String(r.id),
      companyId: String(r.company_id ?? companyId),
      ejercicio: Number(r.ejercicio),
      periodo: Number(r.periodo),
      initialInventory: computed.initialInventory,
      purchasesFromBalance: 0,
      purchasesOverride,
      effectivePurchases: computed.purchasesPeriod,
      finalInventory: computed.finalInventory,
      costOfSales: computed.costOfSales,
      method,
      polizaId: r.poliza_id ? String(r.poliza_id) : null,
      updatedAt: r.updated_at ? String(r.updated_at) : undefined
    };
  });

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

  const payrollPeriodSettings: BackupPayrollPeriodSetting[] = rawPayroll.map((r) => ({
    companyId: String(r.company_id ?? companyId),
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    stateCode: String(r.state_code ?? 'CMX'),
    isnRate: Number(r.isn_rate ?? 4.0),
    imssPatronal: Number(r.imss_patronal ?? 0),
    rcv: Number(r.rcv ?? 0),
    infonavit: Number(r.infonavit ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  }));

  const polizaCfdis: BackupPolizaCfdi[] = rawPolizaCfdis.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    polizaId: String(r.poliza_id),
    cfdiUuid: String(r.cfdi_uuid),
    createdAt: r.created_at ? String(r.created_at) : undefined
  }));

  const bankReconciliationClosures: BackupBankReconciliationClosure[] = rawClosures.map((r) => ({
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    accountId: String(r.account_id),
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    saldoBancoCierre: Number(r.saldo_banco_cierre ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  }));

  const deliverableBranding: BackupDeliverableBranding[] = rawBranding.map((r) => ({
    id: String(r.id),
    scopeKey: String(r.scope_key ?? `comp_${companyId}`),
    companyId: r.company_id ? String(r.company_id) : companyId,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    firmName: String(r.firm_name ?? ''),
    preparerName: String(r.preparer_name ?? 'Auxiliar Contable'),
    auditorName: String(r.auditor_name ?? ''),
    auditorCedula: String(r.auditor_cedula ?? ''),
    legalRepName: String(r.legal_rep_name ?? ''),
    legalRepTitle: String(r.legal_rep_title ?? 'Representante Legal'),
    issuanceCity: String(r.issuance_city ?? 'Ciudad de México'),
    logoDataUrl: r.logo_data_url ? String(r.logo_data_url) : null,
    notesText: String(r.notes_text ?? ''),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  }));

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
