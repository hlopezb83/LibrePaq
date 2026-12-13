import { buildDashboardKpisFromTrialBalance, buildMonthlyTrendFromPolizas } from '../../shared/engine/dashboard.engine';
import { computeFinancialStatementsData, type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { computeProgressiveLedgerEntries } from '../../shared/engine/ledger-balance.engine';
import { collectLedgerDescendants } from '../../shared/engine/ledger-descendants';
import {
  buildSatAnexo24Xml,
  type Anexo24CfdiMetadata,
  type SatAnexo24Options,
  type SatXmlType
} from '../../shared/sat-anexo24';
import type {
  AccountLedgerEntry,
  AccountLedgerResponse,
  AccountWithBalance,
  Company,
  DashboardSummary,
  FinancialStatementsResponse
} from '../../shared/types';
import type { LibrePaqDataClient } from '../data-client.types';
import { buildDespachoMonitorRowsFromSource } from '../despacho-monitor-light';
import { installBrowserSat69BStorage } from '../sat-69b-storage';
import { getGuestDemoState } from './guest-demo-store';

installBrowserSat69BStorage();
import { guestDemoAnnualInventory } from './guest-demo-annual-inventory';
import { guestDemoBankReconciliation } from './guest-demo-bank-reconciliation';
import { guestDemoFiscalOps } from './guest-demo-fiscal-ops';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
import {
  createGuestDemoAccount,
  createGuestDemoCompany,
  deleteGuestDemoAccount,
  exportGuestDemoCompanyBackup,
  replaceGuestDemoCatalog,
  updateGuestDemoAccount
} from './guest-demo-company';
import { buildGuestDemoBankAndOps } from './guest-demo-bank-and-ops';
import { guestDemoFiscalAssets } from './guest-demo-fiscal-assets';
import {
  createDemoBusinessSegment,
  deleteDemoBusinessSegment,
  getDemoSegmentFinancialStatements,
  listDemoBusinessSegments,
  updateDemoBusinessSegment
} from './guest-demo-segments';
import {
  createDemoPolizaTemplate,
  deleteDemoPolizaTemplate,
  listDemoPolizaTemplates,
  updateDemoPolizaTemplate
} from './guest-demo-templates';

function getCompanyOrFirst(companyId: string): Company {
  const s = getGuestDemoState();
  const c = (companyId ? s.companies.find((x) => x.id === companyId) : s.companies[0]) ?? s.companies[0];
  if (!c) throw new Error('Empresa demo no encontrada');
  return c;
}

function buildJoinedMovs(companyId: string): JoinedPolizaMovementInput[] {
  const s = getGuestDemoState();
  return s.polizas
    .filter((p) => p.companyId === companyId)
    .flatMap((p) =>
      p.movements.map((m) => ({
        account_id: m.accountId,
        cargo: m.cargo,
        abono: m.abono,
        polizas: { company_id: p.companyId, ejercicio: p.ejercicio, periodo: p.periodo }
      }))
    );
}

async function getDemoReports(companyId: string, year?: number, period?: number): Promise<FinancialStatementsResponse> {
  const s = getGuestDemoState();
  const company = getCompanyOrFirst(companyId);
  const ejercicio = year || company.currentYear;
  const periodo = period || company.currentPeriod;
  const accs: AccountWithBalance[] = s.accounts
    .filter((a) => a.companyId === company.id)
    .map((a) => ({
      ...a,
      initialBalanceComputed: a.initialBalance,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: a.initialBalance
    }));
  return computeFinancialStatementsData(company, accs, buildJoinedMovs(company.id), ejercicio, periodo);
}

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
  ...guestDemoBankAndOps,
  ...guestDemoFiscalAssets,

  async getCompanies(): Promise<Company[]> {
    return [...getGuestDemoState().companies];
  },

  createCompany: createGuestDemoCompany,
  replaceCompanyCatalog: replaceGuestDemoCatalog,

  async updateCompany(companyId: string, payload: Partial<Company>): Promise<Company> {
    const c = getCompanyOrFirst(companyId);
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
    const c = getCompanyOrFirst(companyId);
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

  async getDashboard(companyId: string, year?: number, period?: number): Promise<DashboardSummary> {
    const s = getGuestDemoState();
    const report = await getDemoReports(companyId, year, period);
    const company = report.company;
    const y = year || company.currentYear;
    const p = period || company.currentPeriod;
    const polizas = s.polizas.filter((pol) => pol.companyId === company.id && pol.ejercicio === y && pol.periodo === p);
    const cfdis = s.cfdis.filter((c) => c.companyId === company.id);
    const { kpis, recentPolizas, pendingCfdis } = buildDashboardKpisFromTrialBalance({
      trialBalance: report.trialBalance,
      polizas,
      cfdis,
      year: y,
      period: p
    });
    const accTypeById = new Map(s.accounts.filter((a) => a.companyId === company.id).map((a) => [a.id, a.type]));
    const trendPols = s.polizas
      .filter((pol) => pol.companyId === company.id && pol.ejercicio === y)
      .map((pol) => ({
        periodo: pol.periodo,
        poliza_movements: pol.movements.map((m) => ({
          cargo: m.cargo,
          abono: m.abono,
          accounts: { type: accTypeById.get(m.accountId) }
        }))
      }));
    const monthlyTrend = buildMonthlyTrendFromPolizas(
      Array.from({ length: 12 }, (_, idx) => idx + 1),
      trendPols
    );
    return { company, kpis, monthlyTrend, recentPolizas, pendingCfdis };
  },

  async getAccountLedger(
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    periodTo?: number
  ): Promise<AccountLedgerResponse | null> {
    const company = getCompanyOrFirst(companyId);
    const rawFrom = period || company.currentPeriod;
    const rawTo = periodTo !== undefined ? periodTo : rawFrom;
    const pFrom = Math.min(rawFrom, rawTo);
    const pTo = Math.max(rawFrom, rawTo);
    const isRange = pTo !== pFrom;

    const rep = await getDemoReports(companyId, year, pFrom);
    const repEnd = isRange ? await getDemoReports(companyId, year, pTo) : rep;
    const acc = rep.trialBalance.find(
      (a) => a.id === accountId || a.code === accountId || a.id.endsWith(`_${accountId}`)
    );
    if (!acc) return null;
    const accEnd = repEnd.trialBalance.find((a) => a.id === acc.id || a.code === acc.code) ?? acc;

    const { ids: descendantIds, codes: descendantCodes } = collectLedgerDescendants(rep.trialBalance, acc);
    if (descendantIds.size === 0) {
      return {
        account: acc,
        ejercicio: rep.ejercicio,
        periodo: pFrom,
        initialBalance: acc.initialBalanceComputed,
        totalCharges: 0,
        totalCredits: 0,
        finalBalance: accEnd.finalBalance,
        entries: []
      };
    }

    const pols = (await guestDemoPolizasCfdi.getPolizas(rep.company.id, rep.ejercicio, 'ALL'))
      .filter((p) => p.periodo >= pFrom && p.periodo <= pTo);
    const rawEntries: AccountLedgerEntry[] = pols.flatMap((p) =>
      p.movements
        .filter((m) => descendantIds.has(m.accountId) || descendantCodes.has(m.accountCode))
        .map((m) => ({
          movementId: m.id, polizaId: p.id, fecha: p.fecha, periodo: p.periodo,
          tipoPoliza: p.tipo, folioPoliza: p.folio, accountCode: m.accountCode, accountName: m.accountName,
          referencia: m.referencia, concepto: m.concepto, cfdiUuid: m.cfdiUuid,
          cargo: m.cargo, abono: m.abono, runningBalance: 0
        }))
    );

    const { entries, totalCharges, totalCredits } = computeProgressiveLedgerEntries({
      initialBalance: acc.initialBalanceComputed,
      nature: acc.nature,
      entries: rawEntries,
      sortChronologically: true
    });

    return {
      account: acc,
      ejercicio: rep.ejercicio,
      periodo: pFrom,
      initialBalance: acc.initialBalanceComputed,
      totalCharges: isRange ? totalCharges : acc.periodCharges,
      totalCredits: isRange ? totalCredits : acc.periodCredits,
      finalBalance: accEnd.finalBalance,
      entries
    };
  },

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

  async getSatXml(
    companyId: string,
    type: SatXmlType,
    year?: number,
    period?: number,
    options?: Omit<SatAnexo24Options, 'cfdiLookup'>
  ): Promise<{ filename: string; type: string; xml: string }> {
    const rep = await getDemoReports(companyId, year, period);
    const y = rep.ejercicio;
    const p = rep.periodo;
    const needsPolizas =
      type === 'polizas' || type === 'auxiliar_folios' || type === 'auxiliar_cuentas';
    const needsCfdiLookup = type === 'polizas' || type === 'auxiliar_folios';
    const periods = p === 13 ? [12, 13] : [p];
    const rows = needsPolizas
      ? await Promise.all(periods.map(period => guestDemoPolizasCfdi.getPolizas(rep.company.id, y, period)))
      : [];
    const pols = Array.from(new Map(rows.flat().map(pol => [pol.id, pol])).values());
    let cfdiLookup: Map<string, Anexo24CfdiMetadata> | undefined;
    if (needsCfdiLookup) {
      const cfdis = await guestDemoPolizasCfdi.getCfdis(rep.company.id);
      cfdiLookup = new Map<string, Anexo24CfdiMetadata>();
      for (const c of cfdis) {
        if (c.uuid) {
          const counterpartRfc = c.direction === 'EMITIDO' ? c.receptorRfc : c.emisorRfc;
          cfdiLookup.set(c.uuid.toUpperCase(), {
            total: c.total,
            rfcContraparte: counterpartRfc,
            moneda: c.moneda,
            tipoCambio: c.tipoCambio
          });
        }
      }
    }
    return buildSatAnexo24Xml(rep.company, y, p, type, rep.trialBalance, pols, {
      ...options,
      cfdiLookup
    });
  }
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
