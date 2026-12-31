import type { UpdateAccountPayload, CreateAccountPayload } from '../data-client-payloads.types';
import type {
  AccountLedgerResponse,
  AccountWithBalance,
  Company,
  CompanyBackupBundle,
  DashboardSummary
} from '../../shared/types';
import type { BatchImportAccountRowPayload, CreateCompanyPayload } from '../data-client.types';
import { buildPeriodQuery, getAuthHeaders } from './api-helpers';
import { jsonBody, jsonHeaders, request } from './api-request';

export const companiesAndAccountsApi = {
  getCompanies: () =>
    request<Company[]>('/api/companies', { headers: getAuthHeaders() }),

  createCompany: (payload: CreateCompanyPayload) =>
    request<Company>('/api/companies', jsonBody('POST', payload, getAuthHeaders())),

  updateCompany: (
    companyId: string,
    payload: {
      name: string;
      rfc: string;
      regimenFiscal: string;
      codigoPostal: string;
    }
  ) =>
    request<Company>(`/api/companies/${encodeURIComponent(companyId)}`, jsonBody('PUT', payload, getAuthHeaders())),

  deleteCompany: (companyId: string) =>
    request<{ deleted: boolean }>(
      `/api/companies/${encodeURIComponent(companyId)}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ),

  updateCompanyPeriod: (companyId: string, currentYear: number, currentPeriod: number) =>
    request<Company>(
      `/api/companies/${encodeURIComponent(companyId)}/period`,
      jsonBody('PATCH', { currentYear, currentPeriod }, getAuthHeaders())
    ),

  getDashboard: (companyId: string, year?: number, period?: number) =>
    request<DashboardSummary>(`/api/dashboard?${buildPeriodQuery(companyId, year, period)}`),

  getAccounts: (companyId: string, year?: number, period?: number) =>
    request<AccountWithBalance[]>(`/api/accounts?${buildPeriodQuery(companyId, year, period)}`),

  getAccountLedger: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    periodTo?: number
  ) =>
    request<AccountLedgerResponse>(
      `/api/accounts/${encodeURIComponent(accountId)}/ledger?${buildPeriodQuery(
        companyId,
        year,
        period
      )}${periodTo ? `&periodTo=${encodeURIComponent(periodTo)}` : ''}`
    ),

  createAccount: (payload: CreateAccountPayload) =>
    request<{ id: string; code: string; name: string }>(
      '/api/accounts',
      jsonBody('POST', payload, getAuthHeaders())
    ),

  updateAccount: (
    accountId: string,
    payload: UpdateAccountPayload
  ) =>
    request<{ updated: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}`,
      jsonBody('PUT', payload, getAuthHeaders())
    ),

  deleteAccount: (accountId: string) =>
    request<{ deleted: boolean; hasMovements?: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}`,
      { method: 'DELETE' }
    ),

  batchImportAccounts: (companyId: string, rows: BatchImportAccountRowPayload[]) =>
    request<{ importedCount: number; updatedCount: number }>(
      '/api/accounts/batch-import',
      jsonBody('POST', { companyId, rows }, getAuthHeaders())
    ),

  async checkCatalogReplaceEligibility(
    companyId: string
  ): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
    const backup = await this.exportCompanyBackup(companyId);
    const hasPolizas = (backup.polizas?.length ?? 0) > 0;
    const hasBankLines = (backup.bankStatementLines?.length ?? 0) > 0;
    return { canReplace: !hasPolizas && !hasBankLines, hasPolizas, hasBankLines };
  },

  replaceCompanyCatalog: (companyId: string, rows: BatchImportAccountRowPayload[]) =>
    request<{ importedCount: number; updatedCount: number }>(
      `/api/companies/${encodeURIComponent(companyId)}/accounts/catalog`,
      { method: 'PUT', headers: jsonHeaders(), body: JSON.stringify({ rows, clear: rows.length === 0 }) }
    ),

  exportCompanyBackup: (companyId: string) =>
    request<CompanyBackupBundle>(`/api/companies/${encodeURIComponent(companyId)}/backup`),

  restoreCompanyBackup: (bundle: CompanyBackupBundle) =>
    request<Company>('/api/companies/restore', jsonBody('POST', bundle))
};
