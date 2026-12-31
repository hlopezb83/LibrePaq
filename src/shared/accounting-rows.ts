import type { FiscalLossCarryforward } from './types/fiscal-annual.types';
import { readTemplateMovements } from './accounting-json';
import type { BackupExtraTables, ExportedOptionalBackupTables } from './backup-tables';
import { computeCostOfSales } from './engine/cost-of-sales.engine';
import type { InventoryPeriodRecord } from './types/cost-of-sales.types';

type Row = Record<string, unknown>;

export function backupAnnualTax(r: Row, companyId: string): ExportedOptionalBackupTables['annualTaxSnapshots'][number] {
  return {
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
  };
}

export function backupInventory(r: Row, companyId: string, purchasesFromBalance: number): InventoryPeriodRecord {
  const purchasesOverride = r.purchases_override == null ? null : Number(r.purchases_override);
  const computed = computeCostOfSales({
    initialInventory: Number(r.initial_inventory ?? 0),
    purchasesPeriod: purchasesOverride ?? purchasesFromBalance,
    finalInventory: Number(r.final_inventory ?? 0)
  });
  return {
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    initialInventory: computed.initialInventory,
    purchasesFromBalance,
    purchasesOverride,
    effectivePurchases: computed.purchasesPeriod,
    finalInventory: computed.finalInventory,
    costOfSales: computed.costOfSales,
    method: r.method === 'PERPETUO' ? 'PERPETUO' : 'ANALITICO',
    polizaId: r.poliza_id ? String(r.poliza_id) : null,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function backupPayroll(r: Row, companyId: string): ExportedOptionalBackupTables['payrollPeriodSettings'][number] {
  return {
    companyId: String(r.company_id ?? companyId),
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    stateCode: String(r.state_code ?? 'CMX'),
    isnRate: Number(r.isn_rate ?? 4.0),
    imssPatronal: Number(r.imss_patronal ?? 0),
    rcv: Number(r.rcv ?? 0),
    infonavit: Number(r.infonavit ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function backupPolizaCfdi(r: Row, companyId: string): ExportedOptionalBackupTables['polizaCfdis'][number] {
  return {
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    polizaId: String(r.poliza_id),
    cfdiUuid: String(r.cfdi_uuid),
    createdAt: r.created_at ? String(r.created_at) : undefined
  };
}

export function backupClosure(r: Row, companyId: string): ExportedOptionalBackupTables['bankReconciliationClosures'][number] {
  return {
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    accountId: String(r.account_id),
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    saldoBancoCierre: Number(r.saldo_banco_cierre ?? 0),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function backupBranding(r: Row, companyId: string): ExportedOptionalBackupTables['deliverableBranding'][number] {
  return {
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
  };
}

export function backupSegment(r: Row, companyId: string, isActive: boolean): BackupExtraTables['businessSegments'][number] {
  return {
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    code: String(r.code ?? ''),
    name: String(r.name ?? ''),
    parentId: r.parent_id ? String(r.parent_id) : null,
    isActive,
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function backupTemplate(r: Row, companyId: string, isActive: boolean): BackupExtraTables['polizaTemplates'][number] {
  return {
    id: String(r.id),
    companyId: String(r.company_id ?? companyId),
    name: String(r.name ?? ''),
    tipo: r.tipo === 'INGRESO' || r.tipo === 'EGRESO' ? r.tipo : 'DIARIO',
    conceptoDefault: String(r.concepto_default ?? ''),
    movementsJson: readTemplateMovements(r.movements_json),
    isActive,
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

function lossBalance(r: Row) {
  return {
    remainingAmount: Number(r.remaining_amount ?? 0),
    inpcFirstUpdateMonth: r.inpc_first_update_month != null ? Number(r.inpc_first_update_month) : null,
    inpcLastApplied: r.inpc_last_applied != null ? Number(r.inpc_last_applied) : null
  };
}

export function workpaperLoss(r: Row) {
  return { lossYear: Number(r.loss_year), ...lossBalance(r) };
}

export function backupLoss(r: Row, companyId: string): BackupExtraTables['fiscalLossCarryforwards'][number] {
  return mapAnnualFiscalLossRow({ ...r, company_id: r.company_id ?? companyId, notes: r.notes || '' });
}

export function mapAnnualFiscalLossRow(r: Row): FiscalLossCarryforward {
  return {
    id: String(r.id),
    companyId: String(r.company_id),
    lossYear: Number(r.loss_year),
    originalAmount: Number(r.original_amount ?? 0),
    appliedAmount: Number(r.applied_amount ?? 0),
    ...lossBalance(r),
    notes: String(r.notes ?? ''),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}

export function mapCustomInpcRow(r: Row) {
  return {
    companyId: String(r.company_id),
    year: Number(r.year),
    month: Number(r.month),
    inpcValue: Number(r.inpc_value),
    source: r.source ? String(r.source) : 'MANUAL',
    updatedAt: r.updated_at ? String(r.updated_at) : undefined
  };
}
