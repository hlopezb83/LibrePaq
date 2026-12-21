import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../../shared/types';
import type { LibrePaqDataClient } from '../data-client.types';
import { buildDespachoMonitorRowsFromSource } from '../despacho-monitor-light';
import { installBrowserSat69BStorage } from '../sat-69b-storage';
import { requireDemoCompany, getGuestDemoState } from './guest-demo-store';
import { guestDemoAnnualInventory } from './guest-demo-annual-inventory';
import { guestDemoBankReconciliation } from './guest-demo-bank-reconciliation';
import { guestDemoFiscalOps } from './guest-demo-fiscal-ops';
import { demoVault } from './demo-vault';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
import { createGuestDemoAccount, createGuestDemoCompany, deleteGuestDemoAccount, exportGuestDemoCompanyBackup, replaceGuestDemoCatalog, updateGuestDemoAccount } from './guest-demo-company';
import { buildGuestDemoBankAndOps } from './guest-demo-bank-and-ops';
import { guestDemoFiscalAssets } from './guest-demo-fiscal-assets';
import { createDemoBusinessSegment, deleteDemoBusinessSegment, getDemoSegmentFinancialStatements, listDemoBusinessSegments, updateDemoBusinessSegment } from './guest-demo-segments';
import { createDemoPolizaTemplate, deleteDemoPolizaTemplate, listDemoPolizaTemplates, updateDemoPolizaTemplate } from './guest-demo-templates';
import { getDemoReports, guestDemoReports } from './guest-demo-reports';

installBrowserSat69BStorage();

const guestDemoBankAndOps = buildGuestDemoBankAndOps({
  getBankReconciliation: guestDemoBankReconciliation.getBankReconciliation.bind(guestDemoBankReconciliation),
  getFiscalWorkpaper: guestDemoFiscalOps.getFiscalWorkpaper.bind(guestDemoFiscalOps),
  getReports: getDemoReports,
  getFixedAssets: guestDemoFiscalOps.getFixedAssets.bind(guestDemoFiscalOps)
});

const baseGuestDemoApi = {
  ...guestDemoBankReconciliation,
  ...guestDemoFiscalOps,
  ...guestDemoAnnualInventory,
  ...guestDemoPolizasCfdi,
  ...demoVault,
  ...guestDemoBankAndOps,
  ...guestDemoFiscalAssets,

  async getCompanies(): Promise<Company[]> {
    return [...getGuestDemoState().companies];
  },

  createCompany: createGuestDemoCompany,
  replaceCompanyCatalog: replaceGuestDemoCatalog,

  async updateCompany(companyId: string, payload: Partial<Company>): Promise<Company> {
    const c = requireDemoCompany(companyId);
    if (payload.id !== undefined && payload.id !== companyId) throw new Error('No se permite cambiar el identificador de empresa.');
    Object.assign(c, payload);
    return { ...c };
  },

  async deleteCompany(companyId: string): Promise<{ deleted: boolean }> {
    const s = getGuestDemoState();
    if (s.companies.length <= 1) throw new Error('Debe existir al menos una empresa activa.');
    s.companies = s.companies.filter((c) => c.id !== companyId);
    return { deleted: true };
  },

  async updateCompanyPeriod(companyId: string, currentYear: number, currentPeriod: number): Promise<Company> {
    const c = requireDemoCompany(companyId);
    c.currentYear = currentYear;
    c.currentPeriod = currentPeriod;
    return { ...c };
  },

  getReports: getDemoReports,

  async getSegmentFinancialStatements(
    companyId: string,
    year: number,
    period: number,
    segmentId: string
  ): Promise<FinancialStatementsResponse> {
    return getDemoSegmentFinancialStatements(companyId, year, period, segmentId);
  },

  listPolizaTemplates: async (companyId: string) => listDemoPolizaTemplates(companyId),
  createPolizaTemplate: async (payload: Parameters<typeof createDemoPolizaTemplate>[0]) =>
    createDemoPolizaTemplate(payload),
  updatePolizaTemplate: async (id: string, payload: Parameters<typeof updateDemoPolizaTemplate>[1]) =>
    updateDemoPolizaTemplate(id, payload),
  deletePolizaTemplate: async (id: string, companyId: string) => deleteDemoPolizaTemplate(id, companyId),
  listBusinessSegments: async (companyId: string) => listDemoBusinessSegments(companyId),
  createBusinessSegment: async (payload: Parameters<typeof createDemoBusinessSegment>[0]) =>
    createDemoBusinessSegment(payload),
  updateBusinessSegment: async (id: string, payload: Parameters<typeof updateDemoBusinessSegment>[1]) =>
    updateDemoBusinessSegment(id, payload),
  deleteBusinessSegment: async (id: string, companyId: string) => deleteDemoBusinessSegment(id, companyId),

  async fetchCloudCfdiXmlBatch(
    ids: readonly string[]
  ): Promise<Array<{ id: string; xml_raw?: string | null }>> {
    const idSet = new Set(ids);
    return getGuestDemoState()
      .cfdis.filter((c) => idSet.has(c.id))
      .map((c) => ({ id: c.id, xml_raw: c.xmlRaw ?? null }));
  },

  async getAccounts(companyId: string, year?: number, period?: number): Promise<AccountWithBalance[]> {
    const rep = await getDemoReports(companyId, year, period);
    return rep.trialBalance;
  },

  createAccount: createGuestDemoAccount,
  updateAccount: updateGuestDemoAccount,
  deleteAccount: deleteGuestDemoAccount,

  getDashboard: guestDemoReports.getDashboard,
  getAccountLedger: guestDemoReports.getAccountLedger,

  async unlinkReversedCancelledCfdis(
    companyId: string,
    cfdiIds: string[],
    _reversePolizaId?: string
  ): Promise<{ unlinkedCount: number }> {
    const s = getGuestDemoState();
    const idSet = new Set(cfdiIds);
    let unlinkedCount = 0;
    for (const c of s.cfdis) {
      if (c.companyId === companyId && idSet.has(c.id) && c.statusSat === 'CANCELADO' && c.polizaId) {
        c.polizaId = null;
        c.polizaFolio = null;
        unlinkedCount += 1;
      }
    }
    return { unlinkedCount };
  },

  getSatXml: guestDemoReports.getSatXml
};

export const guestDemoApi = {
  ...baseGuestDemoApi,
  exportCompanyBackup: exportGuestDemoCompanyBackup,
  fetchDespachoMonitorRows: (companies: readonly Company[]) =>
    companies.length === 0
      ? Promise.resolve([])
      : buildDespachoMonitorRowsFromSource(companies, baseGuestDemoApi)
} satisfies LibrePaqDataClient;

export { withGuestDemoClient } from './guest-demo-proxy';
