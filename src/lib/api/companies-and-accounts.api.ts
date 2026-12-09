import type {
  AccountLedgerResponse,
  AccountWithBalance,
  Company,
  CompanyBackupBundle,
  DashboardSummary
} from '../../shared/types';
import type { BatchImportAccountRowPayload, CreateCompanyPayload } from '../data-client.types';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

export const companiesAndAccountsApi = {
  getCompanies: () =>
    fetchWithTimeout('/api/companies', {
      headers: getAuthHeaders()
    }).then((r) => handleResponse<Company[]>(r)),

  createCompany: (payload: CreateCompanyPayload) =>
    fetchWithTimeout('/api/companies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<Company>(r)),

  updateCompany: (
    companyId: string,
    payload: {
      name: string;
      rfc: string;
      regimenFiscal: string;
      codigoPostal: string;
    }
  ) =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<Company>(r)),

  deleteCompany: (companyId: string) =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    }).then((r) => handleResponse<{ deleted: boolean }>(r)),

  updateCompanyPeriod: (companyId: string, currentYear: number, currentPeriod: number) =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/period`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ currentYear, currentPeriod })
    }).then((r) => handleResponse<Company>(r)),

  getDashboard: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/dashboard?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<DashboardSummary>(r)
    ),

  getAccounts: (companyId: string, year?: number, period?: number) =>
    fetchWithTimeout(`/api/accounts?${buildPeriodQuery(companyId, year, period)}`).then((r) =>
      handleResponse<AccountWithBalance[]>(r)
    ),

  getAccountLedger: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    periodTo?: number
  ) =>
    fetchWithTimeout(
      `/api/accounts/${encodeURIComponent(accountId)}/ledger?${buildPeriodQuery(
        companyId,
        year,
        period
      )}${periodTo ? `&periodTo=${encodeURIComponent(periodTo)}` : ''}`
    ).then((r) => handleResponse<AccountLedgerResponse>(r)),

  createAccount: (payload: {
    companyId: string;
    code: string;
    name: string;
    parentCode: string | null;
    type: string;
    nature: string;
    level: number;
    isAffectable: boolean;
    satGroupCode: string;
    currency?: 'MXN' | 'USD';
    initialBalance: number;
  }) =>
    fetchWithTimeout('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<{ id: string; code: string; name: string }>(r)),

  updateAccount: (
    accountId: string,
    payload: {
      name: string;
      satGroupCode: string;
      type: string;
      nature: string;
      currency?: 'MXN' | 'USD';
      initialBalance: number;
    }
  ) =>
    fetchWithTimeout(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload)
    }).then((r) => handleResponse<{ updated: boolean }>(r)),

  deleteAccount: (accountId: string) =>
    fetchWithTimeout(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE'
    }).then((r) => handleResponse<{ deleted: boolean; hasMovements?: boolean }>(r)),

  batchImportAccounts: (companyId: string, rows: BatchImportAccountRowPayload[]) =>
    fetchWithTimeout('/api/accounts/batch-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ companyId, rows })
    }).then((r) => handleResponse<{ importedCount: number; updatedCount: number }>(r)),

  async checkCatalogReplaceEligibility(
    companyId: string
  ): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
    const backup = await this.exportCompanyBackup(companyId);
    const hasPolizas = (backup.polizas?.length ?? 0) > 0;
    const hasBankLines = (backup.bankStatementLines?.length ?? 0) > 0;
    return { canReplace: !hasPolizas && !hasBankLines, hasPolizas, hasBankLines };
  },

  async replaceCompanyCatalog(
    companyId: string,
    rows: BatchImportAccountRowPayload[]
  ): Promise<{ importedCount: number; updatedCount: number }> {
    const eligibility = await this.checkCatalogReplaceEligibility(companyId);
    if (!eligibility.canReplace) {
      throw new Error('No es posible reemplazar el catálogo: la empresa ya tiene pólizas o líneas bancarias.');
    }
    const existing = await this.getAccounts(companyId);
    const sortedDesc = [...existing].sort((a, b) => b.level - a.level);
    const levels = Array.from(new Set(sortedDesc.map((a) => a.level))).sort((a, b) => b - a);
    for (const lvl of levels) {
      const wave = sortedDesc.filter((a) => a.level === lvl);
      for (const acc of wave) {
        if (Math.abs(acc.initialBalance || 0) >= 0.01) {
          await this.updateAccount(acc.id, {
            name: acc.name,
            satGroupCode: acc.satGroupCode,
            type: acc.type,
            nature: acc.nature,
            initialBalance: 0
          });
        }
        await this.deleteAccount(acc.id);
      }
    }
    return this.batchImportAccounts(companyId, rows);
  },

  exportCompanyBackup: (companyId: string) =>
    fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/backup`).then((r) =>
      handleResponse<CompanyBackupBundle>(r)
    ),

  restoreCompanyBackup: (bundle: CompanyBackupBundle) =>
    fetchWithTimeout('/api/companies/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle)
    }).then((r) => handleResponse<Company>(r))
};
