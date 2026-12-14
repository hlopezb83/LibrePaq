import { buildDashboardKpisFromTrialBalance, buildMonthlyTrendFromPolizas } from '../../shared/engine/dashboard.engine';
import { computeFinancialStatementsData, type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { computeProgressiveLedgerEntries } from '../../shared/engine/ledger-balance.engine';
import { collectLedgerDescendants } from '../../shared/engine/ledger-descendants';
import { buildSatAnexo24Xml, type Anexo24CfdiMetadata, type SatAnexo24Options, type SatXmlType } from '../../shared/sat-anexo24';
import type { AccountLedgerEntry, AccountLedgerResponse, AccountWithBalance, DashboardSummary, FinancialStatementsResponse } from '../../shared/types';
import { requireDemoCompany, getGuestDemoState } from './guest-demo-store';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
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

export async function getDemoReports(companyId: string, year?: number, period?: number): Promise<FinancialStatementsResponse> {
  const s = getGuestDemoState();
  const company = requireDemoCompany(companyId);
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

export const guestDemoReports = {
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
    const company = requireDemoCompany(companyId);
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
