import { fromCents, toCents } from '../../shared/accounting-engine';
import type { Account, AccountNature, AccountType, BankReconciliationResponse, Company, CompanyBackupBundle, FinancialStatementsResponse, FiscalWorkpaperResponse, FixedAssetsResponse } from '../../shared/types';
import type { BankNmApplyItem } from '../data-client.types';
import { guestDemoAdminStubs } from './guest-demo-admin-stubs';
import { buildGuestDemoBankOps } from './guest-demo-bank-ops';
import { applyDemoBankNmMatches } from './guest-demo-n1';
import { getGuestDemoState } from './guest-demo-store';
import { buildGuestDemoClosing } from './guest-demo-cierre';
import { buildGuestDemoDocuments } from './guest-demo-comprobantes';

function demoUnsupported(op: string): never {
  throw new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${op}" requiere conexión a la nube.`);
}

export function buildGuestDemoBankAndOps(deps: {
  getBankReconciliation: (
    companyId: string,
    accountId?: string,
    year?: number,
    period?: number
  ) => Promise<BankReconciliationResponse>;
  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) => Promise<FiscalWorkpaperResponse>;
  getReports: (companyId: string, year?: number, period?: number) => Promise<FinancialStatementsResponse>;
  getFixedAssets: (companyId: string) => Promise<FixedAssetsResponse>;
}) {
  return {
    ...buildGuestDemoBankOps(deps.getBankReconciliation),

    ...buildGuestDemoDocuments(deps),
    ...buildGuestDemoClosing(deps),
    async applyBankNmMatches(
      companyId: string,
      accountId: string,
      items: ReadonlyArray<BankNmApplyItem>,
      year?: number,
      period?: number
    ) {
      const recon = await deps.getBankReconciliation(companyId, accountId, year, period);
      const applied = applyDemoBankNmMatches(companyId, recon, items);
      const updatedRecon = await deps.getBankReconciliation(companyId, accountId, year, period);
      return { ...applied, reconciliation: updatedRecon };
    },

    async batchImportAccounts(
      companyId: string,
      rows: Array<{ code: string; name: string; parentCode?: string | null; type?: string; nature?: string; level?: number; satGroupCode?: string; isAffectable?: boolean; currency?: 'MXN' | 'USD'; initialBalance?: number }>
    ) {
      const s = getGuestDemoState();
      let importedCount = 0;
      let updatedCount = 0;
      for (const r of rows) {
        if (!r.code || !r.name) continue;
        const code = r.code.trim();
        const existing = s.accounts.find((a) => a.companyId === companyId && a.code === code);
        if (existing) {
          existing.name = r.name.trim();
          if (r.parentCode) existing.parentCode = r.parentCode;
          if (r.initialBalance !== undefined) existing.initialBalance = fromCents(toCents(r.initialBalance));
          updatedCount += 1;
        } else {
          const level = r.level ?? 3;
          const acc: Account = {
            id: `${companyId}_${code}`,
            companyId,
            code,
            name: r.name.trim(),
            parentCode: r.parentCode ?? null,
            type: (r.type as AccountType) || 'ACTIVO',
            nature: (r.nature as AccountNature) || 'DEUDORA',
            level,
            isAffectable: r.isAffectable ?? level >= 3,
            satGroupCode: r.satGroupCode || code.slice(0, 3),
            currency: r.currency || 'MXN',
            initialBalance: fromCents(toCents(r.initialBalance ?? 0))
          };
          s.accounts.push(acc);
          importedCount += 1;
        }
      }
      return { importedCount, updatedCount };
    },

    async restoreCompanyBackup(bundle: CompanyBackupBundle): Promise<Company> {
      const s = getGuestDemoState();
      const comp = bundle.company;
      s.companies = [...s.companies.filter((c) => c.id !== comp.id), { ...comp, userId: 'usr_guest_demo' }];
      s.accounts = [...s.accounts.filter((a) => a.companyId !== comp.id), ...(bundle.accounts || [])];
      s.polizas = [...s.polizas.filter((p) => p.companyId !== comp.id), ...(bundle.polizas || [])];
      s.cfdis = [...s.cfdis.filter((c) => c.companyId !== comp.id), ...(bundle.cfdis || [])];
      s.thirdParties = [...s.thirdParties.filter((t) => t.companyId !== comp.id), ...(bundle.thirdParties || [])];
      s.fixedAssets = [...s.fixedAssets.filter((f) => f.companyId !== comp.id), ...(bundle.fixedAssets || [])];
      s.periodLocks = [...s.periodLocks.filter((l) => l.companyId !== comp.id), ...(bundle.periodLocks || [])];
      s.taxParameters = [...s.taxParameters.filter((t) => t.companyId !== comp.id), ...(bundle.taxParameters || [])];
      s.bankLines = [...s.bankLines.filter((b) => b.companyId !== comp.id), ...(bundle.bankStatementLines || [])];
      return comp;
    },

    ...guestDemoAdminStubs,
    saveFielCredentials: async () => demoUnsupported('saveFielCredentials'),
    updateFielAutoSync: async () => demoUnsupported('updateFielAutoSync'),
    generateTestFiel: async () => demoUnsupported('generateTestFiel'),
    executeSatSoapDownload: async () => demoUnsupported('executeSatSoapDownload'),
    verifyPendingSatRequests: async () => demoUnsupported('verifyPendingSatRequests'),
    verifyCfdiSatStatus: async () => demoUnsupported('verifyCfdiSatStatus'),
    verifyCfdisSatBatch: async () => demoUnsupported('verifyCfdisSatBatch')
  };
}
