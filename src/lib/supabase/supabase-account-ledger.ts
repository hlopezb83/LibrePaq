import { getRequiredSupabase, supabase } from '../supabase';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type {
  AccountLedgerEntry,
  AccountLedgerResponse,
  Company,
  PolizaType
} from '../../shared/types';
import { buildLedgerAccountFilter, collectLedgerDescendants } from '../../shared/engine/ledger-descendants';
import { mapSupabaseAccount, mapSupabaseCompany, supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { fetchCompanyMovementSummary } from './supabase-reports-dashboard';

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

    const { ids: descendantIds } = collectLedgerDescendants(
      reportsStart.trialBalance,
      targetAcc
    );
    const ledgerAccountCodeById = new Map(reportsStart.trialBalance.map((a) => [a.id, a.code]));

    const idsArray = Array.from(descendantIds);
    if (idsArray.length === 0) {
      return {
        account: targetAcc,
        ejercicio,
        periodo,
        initialBalance: targetAcc.initialBalanceComputed,
        totalCharges: 0,
        totalCredits: 0,
        finalBalance: targetAccEnd.finalBalance,
        entries: []
      };
    }

    const movementsData: Array<Record<string, unknown>> = [];
    for (const idChunk of chunkArray(idsArray, 100)) {
      const codeChunk = idChunk
        .map((id) => ledgerAccountCodeById.get(id))
        .filter((c): c is string => Boolean(c));
      const orFilter = buildLedgerAccountFilter(idChunk, codeChunk);
      const chunkRows = await fetchAllRows(async (from, to) => {
        let query = getRequiredSupabase()
          .from('poliza_movements')
          .select(`
            id,
            poliza_id,
            account_id,
            account_code,
            account_name,
            referencia,
            concepto,
            cfdi_uuid,
            cargo,
            abono,
            polizas!inner(id, company_id, ejercicio, periodo, tipo, folio, fecha)
          `)
          .eq('polizas.company_id', company.id)
          .eq('polizas.ejercicio', ejercicio);
        query = isRange
          ? query.gte('polizas.periodo', periodo).lte('polizas.periodo', effectiveTo)
          : query.eq('polizas.periodo', periodo);
        return query
          .or(orFilter)
          .order('id', { ascending: true })
          .range(from, to);
      });
      movementsData.push(...chunkRows);
    }

    interface SupabasePolizaMovementRow {
      id: string;
      poliza_id: string;
      account_id: string;
      account_code: string;
      account_name: string;
      referencia: string | null;
      concepto: string | null;
      cfdi_uuid: string | null;
      cargo: number | string;
      abono: number | string;
      polizas: {
        id: string;
        company_id: string;
        ejercicio: number;
        periodo: number;
        tipo: string;
        folio: number;
        fecha: string;
      } | null;
    }

    const rows = (movementsData || []) as unknown as SupabasePolizaMovementRow[];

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

    let runningCents = toCents(targetAcc.initialBalanceComputed);
    let sumChargesCents = 0;
    let sumCreditsCents = 0;
    const entries: AccountLedgerEntry[] = rows.map((r) => {
      const cargoCents = toCents(Number(r.cargo || 0));
      const abonoCents = toCents(Number(r.abono || 0));
      sumChargesCents += cargoCents;
      sumCreditsCents += abonoCents;

      if (targetAcc.nature === 'DEUDORA') {
        runningCents += cargoCents - abonoCents;
      } else {
        runningCents += abonoCents - cargoCents;
      }

      return {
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
        cargo: fromCents(cargoCents),
        abono: fromCents(abonoCents),
        runningBalance: fromCents(runningCents)
      };
    });

    return {
      account: targetAcc,
      ejercicio,
      periodo,
      initialBalance: targetAcc.initialBalanceComputed,
      totalCharges: isRange ? fromCents(sumChargesCents) : targetAcc.periodCharges,
      totalCredits: isRange ? fromCents(sumCreditsCents) : targetAcc.periodCredits,
      finalBalance: targetAccEnd.finalBalance,
      entries
    };
  }
};
