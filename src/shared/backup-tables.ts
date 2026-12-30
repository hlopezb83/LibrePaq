import type { CompanyBackupBundle } from './types';

// Los vínculos se eliminan antes de los registros que referencian en ambos motores.
export const OPTIONAL_BACKUP_TABLES = Object.freeze([
  'bank_statement_matches',
  'bank_reconciliation_closures',
  'despacho_deliverable_branding',
  'poliza_cfdis',
  'payroll_period_settings',
  'accounting_rules',
  'annual_tax_snapshots',
  'inventory_periods',
  'poliza_templates',
  'business_segments',
  'custom_inpc_entries',
  'fiscal_loss_carryforwards'
] as const);

export interface ExtendedBackupBundle extends CompanyBackupBundle {
  /** Filas originales de poliza_pedimentos cuando la tabla existe en el origen. */
  polizaPedimentos?: Array<Record<string, unknown>>;
  payrollPeriodSettings?: Array<{
    companyId: string; ejercicio: number; periodo: number; stateCode: string;
    isnRate: number; imssPatronal: number; rcv: number; infonavit: number; updatedAt?: string;
  }>;
  polizaCfdis?: Array<{
    id: string;
    companyId: string;
    polizaId: string;
    cfdiUuid: string;
    createdAt?: string;
  }>;
  bankReconciliationClosures?: Array<{
    id: string;
    companyId: string;
    accountId: string;
    ejercicio: number;
    periodo: number;
    saldoBancoCierre: number;
    updatedAt?: string;
  }>;
  deliverableBranding?: Array<{
    id: string;
    scopeKey: string;
    companyId?: string | null;
    organizationId?: string | null;
    firmName: string;
    preparerName: string;
    auditorName: string;
    auditorCedula: string;
    legalRepName: string;
    legalRepTitle: string;
    issuanceCity: string;
    logoDataUrl?: string | null;
    notesText: string;
    updatedAt?: string;
  }>;
}

export type ExportedOptionalBackupTables = Required<Pick<ExtendedBackupBundle,
  'accountingRules' | 'annualTaxSnapshots' | 'inventoryPeriods' | 'bankStatementMatches' |
  'payrollPeriodSettings' | 'polizaCfdis' | 'bankReconciliationClosures' | 'deliverableBranding'
>>;

export type BackupExtraTables = Required<Pick<CompanyBackupBundle,
  'businessSegments' | 'polizaTemplates' | 'customInpcEntries' | 'fiscalLossCarryforwards'
>>;
