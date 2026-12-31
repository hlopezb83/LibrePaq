import { getRequiredSupabase, supabase } from '../supabase';
import { buildAccountLedger } from '../../shared/engine/ledger-balance.engine';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type { AccountLedgerResponse, Company, PolizaType } from '../../shared/types';
import { collectLedgerDescendants } from '../../shared/engine/ledger-descendants';
import { mapSupabaseAccount, mapSupabaseCompany, supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { fetchCompanyMovementSummary } from './supabase-reports-dashboard';
import { fetchLedgerRows } from './supabase-ledger-queries';

export const supabaseAccountLedger = {
  async getAccountLedger(
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    periodTo?: number
  ): Promise<AccountLedgerResponse | null> {
    if (!supabase) throw new Error('Supabase no disponible');

    let company: Company | undefined;
    if (companyId) {
      const { data: cData } = await supabase
        .from('companies')
        .select('*')
        .eq('id', companyId)
        .maybeSingle();
      if (cData) company = mapSupabaseCompany(cData);
    }
    if (!company) {
      const companies = await supabaseCompaniesAndAccounts.getCompanies();
      company = companyId ? companies.find((c) => c.id === companyId) : companies[0];
    }
    if (!company) throw new Error(companyId ? `Empresa no encontrada: ${companyId}` : 'No hay empresas registradas');

    const ejercicio = year || company.currentYear;
    const rawFrom = period || company.currentPeriod;
    const rawTo = periodTo !== undefined ? periodTo : rawFrom;
    const periodo = Math.min(rawFrom, rawTo);
    const effectiveTo = Math.max(rawFrom, rawTo);
    const isRange = effectiveTo !== periodo;

    const [rawAccounts, movSummary] = await Promise.all([
      fetchAllRows(async (from, to) =>
        getRequiredSupabase()
          .from('accounts')
          .select('*')
          .eq('company_id', company.id)
          .order('code', { ascending: true })
          .range(from, to)
      ),
      fetchCompanyMovementSummary(company.id, ejercicio)
    ]);

    const catalogAccounts = rawAccounts.map(mapSupabaseAccount);
    const reportsStart = computeFinancialStatementsData(
      company,
      catalogAccounts,
      movSummary,
      ejercicio,
      periodo
    );
    const reportsEnd = isRange
      ? computeFinancialStatementsData(company, catalogAccounts, movSummary, ejercicio, effectiveTo)
      : null;

    const targetAcc = reportsStart.trialBalance.find(
      (a) => a.id === accountId || a.code === accountId || a.id.endsWith(`_${accountId}`)
    );
    if (!targetAcc) return null;
    const targetAccEnd =
      reportsEnd?.trialBalance.find((a) => a.id === targetAcc.id || a.code === targetAcc.code) ??
      targetAcc;

    const idsArray = [...collectLedgerDescendants(reportsStart.trialBalance, targetAcc).ids];
    // El orden de nube usa la fecha completa antes de recortarla a YYYY-MM-DD.
    const ledger = {
      account: targetAcc, ejercicio, periodo, isRange, finalBalance: targetAccEnd.finalBalance,
      sortChronologically: false
    };
    if (!idsArray.length) return buildAccountLedger(ledger);

    const rows = await fetchLedgerRows(
      company.id, idsArray, ejercicio, periodo, effectiveTo, isRange
    );

    rows.sort((a, b) => {
      const perA = Number(a.polizas?.periodo || 0);
      const perB = Number(b.polizas?.periodo || 0);
      if (perA !== perB) return perA - perB;
      const fechaA = a.polizas?.fecha || '';
      const fechaB = b.polizas?.fecha || '';
      if (fechaA !== fechaB) return fechaA.localeCompare(fechaB);
      const folioA = a.polizas?.folio || 0;
      const folioB = b.polizas?.folio || 0;
      if (folioA !== folioB) return folioA - folioB;
      return a.id.localeCompare(b.id);
    });

    return buildAccountLedger(ledger, rows.map(r => ({
      movementId: r.id,
      polizaId: r.poliza_id,
      fecha: r.polizas?.fecha ? r.polizas.fecha.slice(0, 10) : `${ejercicio}-${String(periodo).padStart(2, '0')}-01`,
      periodo: Number(r.polizas?.periodo || periodo),
      tipoPoliza: (r.polizas?.tipo as PolizaType) || 'DIARIO',
      folioPoliza: Number(r.polizas?.folio || 0),
      accountCode: r.account_code,
      accountName: r.account_name,
      referencia: r.referencia || '',
      concepto: r.concepto || '',
      cfdiUuid: r.cfdi_uuid || null,
      cargo: Number(r.cargo || 0),
      abono: Number(r.abono || 0)
    })));
  }
};
