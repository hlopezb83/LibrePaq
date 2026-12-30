import type { PolizaTemplateInput, BusinessSegmentInput } from '../shared/types/segments-templates.types';
import type { ReclassifyAccountInput } from '../shared/types/chart.types';
import type { CreateFixedAssetInput, RetireFixedAssetInput } from '../shared/types/period-assets.types';
import type { SaveTaxParametersPayload } from '../shared/types/workpaper.types';
import type { IncomingBankCsvLine } from '../shared/engine/bank-statement-import';
import type { PeriodLockInput } from '../shared/types/fiscal.types';
import type { VerifyPendingSatResult } from '../shared/types/sat-fiel.types';
import type {
  AdminAuditLogEntry, AdminAuditLogsPageQuery, AdminBroadcastMessage, AdminCompaniesPageQuery,
  AdminCompanyDetail, AdminCompanySummary, AdminPaginatedResponse, AdminPlatformAlert,
  AdminPlatformMetrics, AdminSatHealthResponse, AdminUsersPageQuery, AdminUserStatusPayload,
  AdminUserSummary, PlatformAlertStatus, PlatformRole, WorkspaceQuota, WorkspaceQuotaPayload
} from '../shared/admin-types';
import type { BankCounterLineInput } from '../shared/engine/bank-poliza-plan.engine';
import type { Sat69BRecord } from '../shared/sat-69b';
import type { SatAnexo24Options, SatXmlType } from '../shared/sat-anexo24';
import type {
  AccountLedgerResponse, AccountWithBalance, BankReconciliationResponse, BusinessSegment, CfdiDocument,
  Company, CompanyBackupBundle, CustomInpcEntry, CxcCxpAgingResponse, DashboardSummary,
  DiotReportResponse, FielCredentialStatus, FinancialStatementsResponse, FiscalWorkpaperResponse,
  FixedAssetsResponse, PeriodLock, Poliza, PolizaTemplate, SatAutoSyncFrequency,
  SatCfdiStatusCheckResult, SatDownloadRequestRecord, TaxParametersRecord, ThirdPartyRecord
} from '../shared/types';
import type { AccountingRuleRecord, UpsertAccountingRulePayload } from '../shared/types/accounting-rules.types';
import type { AnnualTaxSummaryResponse, SaveAnnualTaxInputsPayload } from '../shared/types/annual-tax.types';
import type {
  BankN1ApplyItem, BankN1ApplyResponse, BankN1MatchProposal, BankN1ProposeResponse, ExtractBankPdfResponse
} from '../shared/types/bank-n1.types';
import type { InventoryPeriodRecord, SaveInventoryPeriodPayload } from '../shared/types/cost-of-sales.types';
import type { FiscalLossCarryforward, CustomInpcInput } from '../shared/types/fiscal-annual.types';
import type {
  AutoPolizaOptionsPayload, BankNmApplyItem, BatchImportAccountRowPayload, CloseYearPolizaOptions,
  Cloud69BMatch, CreateCompanyPayload, CreatePolizaPayload, DeliverableBrandingConfig,
  DespachoClientHealthRow, DofRateLookupResult, ExecuteSatSoapDownloadPayload,
  ExecuteSatSoapDownloadResult, GetCfdisOptions, ImportBankPdfLineInput, PayrollPeriodSettingsRecord,
  SatBatchVerifyResultWithErrors, UpdateFixedAssetPayload, UpdatePolizaPayload,
  UpdateUserProfileWorkspacePayload, UploadCfdiPayload, UpdateAccountPayload, CreateAccountPayload,
  SaveBrandingOptions
} from './data-client-payloads.types';

export type {
  AutoPolizaOptionsPayload, BankNmApplyItem, BatchImportAccountRowPayload, Cloud69BMatch,
  CreateCompanyPayload, CreatePolizaPayload, DeliverableBrandingConfig, DofRateLookupResult,
  ExecuteSatSoapDownloadPayload, ExecuteSatSoapDownloadResult, GetCfdisOptions, PayrollPeriodSettingsRecord,
  SatBatchVerifyResultWithErrors, UpdatePolizaPayload, UploadCfdiPayload
};

/** Contrato único de acceso a datos para Cloud (Supabase), Servidor Local (REST) y Demo Sandbox. */
import type { VaultReader } from '../shared/vault-query';
import type { JournalReader } from '../shared/journal-query';
import type { CountReader } from '../shared/workspace-count';
export interface LibrePaqDataClient extends VaultReader, JournalReader, CountReader {
  getCompanies: () => Promise<Company[]>;
  createCompany: (payload: CreateCompanyPayload) => Promise<Company>;
  updateCompany: (companyId: string, payload: { name: string; rfc: string; regimenFiscal: string; codigoPostal: string }) => Promise<Company>;
  deleteCompany: (companyId: string) => Promise<{ deleted: boolean }>;
  updateCompanyPeriod: (companyId: string, currentYear: number, currentPeriod: number) => Promise<Company>;
  getDashboard: (companyId: string, year?: number, period?: number) => Promise<DashboardSummary>;
  getAccounts: (companyId: string, year?: number, period?: number) => Promise<AccountWithBalance[]>;
  getAccountLedger: (companyId: string, accountId: string, year?: number, period?: number, periodTo?: number) => Promise<AccountLedgerResponse | null>;
  createAccount: (payload: CreateAccountPayload) => Promise<{ id: string; code: string; name: string }>;
  updateAccount: (accountId: string, payload: UpdateAccountPayload) => Promise<{ updated: boolean }>;
  deleteAccount: (accountId: string) => Promise<{ deleted: boolean; hasMovements?: boolean }>;
  batchImportAccounts: (companyId: string, rows: BatchImportAccountRowPayload[]) => Promise<{ importedCount: number; updatedCount: number }>;
  replaceCompanyCatalog: (companyId: string, rows: BatchImportAccountRowPayload[]) => Promise<{ importedCount: number; updatedCount: number }>;
  checkCatalogReplaceEligibility: (companyId: string) => Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }>;
  exportCompanyBackup: (companyId: string) => Promise<CompanyBackupBundle>;
  restoreCompanyBackup: (bundle: CompanyBackupBundle) => Promise<Company>;

  getPolizas: (companyId: string, year?: number, period?: number | 'ALL', polizaId?: string) => Promise<Poliza[]>;
  createPoliza: (payload: CreatePolizaPayload) => Promise<Poliza>;
  updatePoliza: (polizaId: string, payload: UpdatePolizaPayload) => Promise<{ updated: boolean }>;
  deletePoliza: (polizaId: string, opts?: { skipAssetRevert?: boolean; actorRole?: string | null }) => Promise<{ deleted: boolean }>;
  transitionPolizaReviewStatus: (companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') => Promise<{ id: string; companyId: string; reviewStatus: string }>;
  closeYearPoliza: (companyId: string, optionsOrYear?: number | boolean | CloseYearPolizaOptions, explicitYear?: number) => Promise<{ closed: boolean; polizaId: string; utilidadTraspasada: number }>;
  reclassifyAccountMovements: (payload: ReclassifyAccountInput) => Promise<{ updatedMovementsCount: number; affectedPolizasCount: number }>;

  getCfdis: (companyId: string, opts?: GetCfdisOptions) => Promise<CfdiDocument[]>;
  uploadCfdi: (payload: UploadCfdiPayload) => Promise<CfdiDocument>;
  batchUploadCfdiXmls: (companyId: string, xmlList: string[]) => Promise<{ uploaded: CfdiDocument[]; skippedDuplicates: number; skippedLocked?: number; rejectedForeign?: number; rejectedErrors?: string[] }>;
  autoPolizaFromCfdi: (cfdiId: string, options?: AutoPolizaOptionsPayload) => Promise<Poliza>;
  batchAutoPolizaFromCfdis: (cfdiIds: string[], options?: AutoPolizaOptionsPayload, onProgress?: (current: number, total: number) => void) => Promise<{ createdPolizas: Poliza[]; count: number; failedCount?: number; errors?: Array<{ cfdiId: string; uuid?: string; error: string }> }>;
  deleteCfdi: (cfdiId: string) => Promise<{ deleted: boolean }>;
  getCfdiXml: (cfdiId: string) => Promise<string>;
  fetchCloudCfdiXmlBatch: (ids: readonly string[]) => Promise<Array<{ id: string; xml_raw?: string | null }>>;
  unlinkReversedCancelledCfdis: (companyId: string, cfdiIds: string[], reversePolizaId?: string) => Promise<{ unlinkedCount: number }>;
  verifyCfdiSatStatus: (cfdiId: string) => Promise<SatCfdiStatusCheckResult & { cancelledWithPoliza?: boolean }>;
  verifyCfdisSatBatch: (companyId: string, cfdiIds: string[]) => Promise<SatBatchVerifyResultWithErrors>;
  checkRfcsAgainstCloud69B: (rfcs: string[], companyId?: string) => Promise<{ checkedCount: number; matches: Cloud69BMatch[] }>;
  upsert69BBatchToCloud: (records: Sat69BRecord[], opts?: { companyId?: string; onProgress?: (done: number, total: number) => void }) => Promise<{ upsertedCount: number }>;

  getReports: (companyId: string, year?: number, period?: number, options?: { ignoreCierreAnual?: boolean; activeExercise?: true }) => Promise<FinancialStatementsResponse>;
  getSegmentFinancialStatements: (companyId: string, year: number, period: number, segmentId: string) => Promise<FinancialStatementsResponse>;
  getSatXml: (companyId: string, type: SatXmlType, year?: number, period?: number, options?: Omit<SatAnexo24Options, 'cfdiLookup'>) => Promise<{ filename: string; type: string; xml: string }>;
  getDiotReport: (companyId: string, year?: number, period?: number) => Promise<DiotReportResponse>;
  getCxcCxpAging: (companyId: string, asOfIso?: string) => Promise<CxcCxpAgingResponse>;

  getBankReconciliation: (companyId: string, accountId: string, year?: number, period?: number) => Promise<BankReconciliationResponse>;
  addBankStatementLines: (payload: { companyId: string; accountId: string; lines: IncomingBankCsvLine[] }) => Promise<BankReconciliationResponse>;
  autoMatchBankReconciliation: (companyId: string, accountId: string, year?: number, period?: number) => Promise<{ matchedCount: number; reconciliation: BankReconciliationResponse }>;
  manualMatchBankLine: (lineId: string, movementId: string) => Promise<{ matched: boolean; reconciliation: BankReconciliationResponse }>;
  deleteBankStatementLine: (lineId: string) => Promise<{ deleted: boolean; reconciliation: BankReconciliationResponse }>;
  unmatchBankLine: (lineId: string) => Promise<{ unmatched: boolean; reconciliation: BankReconciliationResponse }>;
  createPolizaFromBankLine: (lineId: string, options?: { counterAccountCode?: string; desglosarIva?: boolean; counterLines?: ReadonlyArray<BankCounterLineInput> }) => Promise<{ createdPolizaId: string; reconciliation: BankReconciliationResponse }>;
  saveBankClosureBalance: (companyId: string, accountId: string, ejercicio: number, periodo: number, saldoBancoCierre: number) => Promise<void>;
  deleteBankClosureBalance: (companyId: string, accountId: string, ejercicio: number, periodo: number) => Promise<void>;
  proposeBankN1Matches: (companyId: string, accountId: string, year?: number, period?: number, maxGroupSize?: number, toleranceCents?: number) => Promise<BankN1ProposeResponse>;
  applyBankN1Matches: (companyId: string, accountId: string, items: ReadonlyArray<BankN1ApplyItem | BankN1MatchProposal>, year?: number, period?: number) => Promise<BankN1ApplyResponse>;
  applyBankNmMatches: (companyId: string, accountId: string, items: ReadonlyArray<BankNmApplyItem>, year?: number, period?: number) => Promise<BankN1ApplyResponse>;
  importBankPdfLines: (companyId: string, accountId: string, lines: ReadonlyArray<ImportBankPdfLineInput>) => Promise<BankReconciliationResponse>;
  extractBankPdfStatement: (companyId: string, data: string, mimeType?: string) => Promise<ExtractBankPdfResponse>;

  getFielStatus: (companyId: string) => Promise<FielCredentialStatus>;
  saveFielCredentials: (payload: { companyId: string; cerBase64?: string; keyBase64?: string; passphrase: string }) => Promise<FielCredentialStatus>;
  updateFielAutoSync: (payload: { companyId: string; enabled: boolean; frequency: SatAutoSyncFrequency }) => Promise<Partial<FielCredentialStatus>>;
  generateTestFiel: (companyId: string, passphrase: string) => Promise<{ status: FielCredentialStatus; generatedFiles: { cerBase64: string; keyBase64: string; passphrase: string } }>;
  getSatDownloadRequests: (companyId: string) => Promise<SatDownloadRequestRecord[]>;
  executeSatSoapDownload: (payload: ExecuteSatSoapDownloadPayload) => Promise<ExecuteSatSoapDownloadResult>;
  verifyPendingSatRequests: (companyId: string) => Promise<VerifyPendingSatResult>;

  getPeriodLock: (companyId: string, year?: number, period?: number) => Promise<PeriodLock>;
  getPeriodLocksByYear: (companyId: string, ejercicio: number) => Promise<PeriodLock[]>;
  setPeriodLock: (payload: PeriodLockInput) => Promise<PeriodLock>;

  getThirdParties: (companyId: string) => Promise<ThirdPartyRecord[]>;
  saveThirdParty: (payload: Omit<ThirdPartyRecord, 'id' | 'updatedAt'> & { id?: string | null }) => Promise<ThirdPartyRecord>;
  deleteThirdParty: (companyId: string, thirdPartyId: string) => Promise<{ deleted: boolean }>;

  getFixedAssets: (companyId: string, year?: number, period?: number) => Promise<FixedAssetsResponse>;
  createFixedAsset: (payload: CreateFixedAssetInput) => Promise<FixedAssetsResponse>;
  updateFixedAsset: (assetId: string, payload: UpdateFixedAssetPayload, targetYear?: number, targetPeriod?: number) => Promise<FixedAssetsResponse>;
  retireFixedAsset: (assetId: string, payload: RetireFixedAssetInput) => Promise<{ assets: FixedAssetsResponse; poliza: Poliza | null }>;
  deleteFixedAsset: (assetId: string) => Promise<{ deleted: boolean }>;
  generateDepreciationPoliza: (companyId: string, year?: number, period?: number) => Promise<Poliza>;

  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) => Promise<FiscalWorkpaperResponse>;
  getTaxParameters: (companyId: string, year?: number, period?: number) => Promise<TaxParametersRecord>;
  saveTaxParameters: (payload: SaveTaxParametersPayload) => Promise<TaxParametersRecord>;
  generateTaxProvisionPoliza: (companyId: string, year?: number, period?: number) => Promise<Poliza>;
  generateExchangePoliza: (companyId: string, year?: number, period?: number) => Promise<Poliza>;
  listCustomInpcEntries: (companyId: string) => Promise<CustomInpcEntry[]>;
  upsertCustomInpcEntry: (payload: CustomInpcInput) => Promise<CustomInpcEntry>;
  deleteCustomInpcEntry: (companyId: string, year: number, month: number) => Promise<void>;
  fetchDofUsdRateForDate: (isoDate: string) => Promise<DofRateLookupResult>;

  getAnnualTaxSummary: (companyId: string, ejercicio?: number) => Promise<AnnualTaxSummaryResponse>;
  saveAnnualTaxInputs: (companyId: string, payload: SaveAnnualTaxInputsPayload) => Promise<AnnualTaxSummaryResponse>;
  listFiscalLosses: (companyId: string) => Promise<FiscalLossCarryforward[]>;
  upsertFiscalLoss: (companyId: string, payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & { id?: string; ejercicio?: number }) => Promise<FiscalLossCarryforward[]>;
  deleteFiscalLoss: (companyId: string, lossId: string, ejercicio?: number) => Promise<FiscalLossCarryforward[]>;

  getInventoryPeriod: (companyId: string, ejercicio?: number, periodo?: number) => Promise<InventoryPeriodRecord>;
  saveInventoryPeriod: (companyId: string, payload: SaveInventoryPeriodPayload) => Promise<InventoryPeriodRecord>;
  listAccountingRules: (companyId: string) => Promise<AccountingRuleRecord[]>;
  upsertAccountingRule: (payload: UpsertAccountingRulePayload) => Promise<AccountingRuleRecord>;
  deleteAccountingRule: (companyId: string, ruleId: string) => Promise<{ deleted: boolean }>;

  listPolizaTemplates: (companyId: string) => Promise<PolizaTemplate[]>;
  createPolizaTemplate: (payload: PolizaTemplateInput) => Promise<PolizaTemplate>;
  updatePolizaTemplate: (id: string, payload: PolizaTemplateInput) => Promise<PolizaTemplate>;
  deletePolizaTemplate: (id: string, companyId: string) => Promise<{ deleted: boolean }>;
  listBusinessSegments: (companyId: string) => Promise<BusinessSegment[]>;
  createBusinessSegment: (payload: BusinessSegmentInput) => Promise<BusinessSegment>;
  updateBusinessSegment: (id: string, payload: BusinessSegmentInput) => Promise<BusinessSegment>;
  deleteBusinessSegment: (id: string, companyId: string) => Promise<{ deleted: boolean }>;

  getPayrollPeriodSettings: (companyId: string, ejercicio: number, periodo: number) => Promise<PayrollPeriodSettingsRecord>;
  savePayrollPeriodSettings: (payload: PayrollPeriodSettingsRecord) => Promise<PayrollPeriodSettingsRecord>;
  loadDeliverableBranding: (companyId: string, options?: { organizationId?: string | null; year?: number; period?: number }) => Promise<DeliverableBrandingConfig>;
  saveDeliverableBranding: (companyId: string, config: DeliverableBrandingConfig, options?: SaveBrandingOptions) => Promise<{ savedToCloud: boolean }>;
  fetchDespachoMonitorRows: (companies: readonly Company[]) => Promise<DespachoClientHealthRow[]>;

  getAdminMetrics: () => Promise<AdminPlatformMetrics>;
  getAdminCompanies: () => Promise<AdminCompanySummary[]>;
  getAdminCompaniesPaginated: (query?: AdminCompaniesPageQuery) => Promise<AdminPaginatedResponse<AdminCompanySummary>>;
  getAdminUsers: () => Promise<AdminUserSummary[]>;
  getAdminUsersPaginated: (query?: AdminUsersPageQuery) => Promise<AdminPaginatedResponse<AdminUserSummary>>;
  getActiveBroadcast: () => Promise<AdminBroadcastMessage | null>;
  publishBroadcast: (payload: { title: string; message: string; type: 'info' | 'warning' | 'success'; expiresAt?: string | null }) => Promise<AdminBroadcastMessage>;
  clearBroadcast: () => Promise<void>;
  getAdminSatHealth: () => Promise<AdminSatHealthResponse>;
  getAdminCompanyDetail: (companyId: string) => Promise<AdminCompanyDetail>;
  setAdminUserStatus: (userId: string, payload: AdminUserStatusPayload) => Promise<{ userId: string; status: 'ACTIVO' | 'SUSPENDIDO' }>;
  setAdminUserRole: (userId: string, platformRole: PlatformRole) => Promise<{ userId: string; platformRole: PlatformRole }>;
  deleteAdminCompany: (companyId: string) => Promise<{ deleted: boolean; companyId: string }>;
  getAdminAuditLogs: (limit?: number) => Promise<AdminAuditLogEntry[]>;
  getAdminAuditLogsPaginated: (query?: AdminAuditLogsPageQuery) => Promise<AdminPaginatedResponse<AdminAuditLogEntry>>;
  recordAdminAuditLog: (payload: { action: string; targetType: string; targetId?: string; metadata?: Record<string, unknown> }) => Promise<void>;
  getWorkspaceQuota: (workspaceId: string) => Promise<WorkspaceQuota>;
  upsertWorkspaceQuota: (workspaceId: string, payload: WorkspaceQuotaPayload) => Promise<WorkspaceQuota>;
  getAdminPlatformAlerts: (status?: 'ALL' | PlatformAlertStatus) => Promise<AdminPlatformAlert[]>;
  runAdminHealthScan: () => Promise<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }>;
  updateAdminPlatformAlertStatus: (alertId: string, status: PlatformAlertStatus) => Promise<AdminPlatformAlert>;
  getBroadcastMessage: () => AdminBroadcastMessage | null;
  setBroadcastMessage: (msg: AdminBroadcastMessage | null) => void;
  updateUserProfileWorkspace: (payload: UpdateUserProfileWorkspacePayload) => Promise<void>;
}
