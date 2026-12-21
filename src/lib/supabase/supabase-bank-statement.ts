import { getRequiredSupabase, supabase } from '../supabase';
import { fromCents, sumCents } from '../../shared/engine/invariants-and-math';
import { parseCalendarDate } from '../../shared/date-utils';
import type { BankReconciliationResponse } from '../../shared/types';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { isOnOrBeforeCutoff } from '../../shared/engine/bank-line-dedup';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { buildBankReconciliationViewRows, deduplicateBankLinesByOccurrence, fetchActiveN1MatchedMap, fetchBankClosureBalance, fetchPolizasUpToCutoffForBank, mapBankStatementLine } from './supabase-bank-helpers';
import { validateSupabaseBankLineAmounts } from './supabase-bank-validation';

export const bankStatement = {
  async getBankReconciliation(
    companyId: string, accountId: string, year?: number, period?: number
  ): Promise<BankReconciliationResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    let currentYear = year;
    let currentPeriod = period;
    if (!currentYear || !currentPeriod) {
      const { data: comp } = await supabase
        .from('companies')
        .select('current_year, current_period')
        .eq('id', companyId)
        .maybeSingle();
      currentYear = currentYear || Number(comp?.current_year) || 2026;
      currentPeriod = currentPeriod || Number(comp?.current_period) || 10;
    }
    const accounts = await supabaseCompaniesAndAccounts.getAccounts(companyId, currentYear, currentPeriod);
    const effectiveAcc = accounts.find((a) => a.id === accountId) ||
      accounts.find((a) => a.code.startsWith('102')) || {
        id: accountId || 'acc_bancos', companyId, code: '102-01-001',
        name: 'Bancos Nacionales Moneda Nacional', parentCode: '102-00-000',
        type: 'ACTIVO' as const, nature: 'DEUDORA' as const, level: 3,
        isAffectable: true, satGroupCode: '102.01', currency: 'MXN' as const,
        initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0
      };

    const lines = await fetchAllRows(async (from, to) => {
      let query = getRequiredSupabase()
        .from('bank_statement_lines')
        .select('*')
        .eq('company_id', companyId)
        .lte('ejercicio', currentYear);

      if (accountId) query = query.eq('account_id', accountId);
      return query.order('fecha', { ascending: true }).order('id', { ascending: true }).range(from, to);
    });

    const allMappedLines = lines
      .map((l) => mapBankStatementLine(l as Record<string, unknown>, effectiveAcc.id))
      .filter((l) => isOnOrBeforeCutoff(l.ejercicio, l.periodo, currentYear!, currentPeriod!));

    const allLineIds = new Set(allMappedLines.filter((l) => Boolean(l.matchedMovementId)).map((l) => l.id));
    const [n1Map, allPolizas, saldoBancoCierre] = await Promise.all([
      fetchActiveN1MatchedMap(companyId, allLineIds),
      fetchPolizasUpToCutoffForBank(companyId, currentYear, currentPeriod, effectiveAcc),
      fetchBankClosureBalance(companyId, effectiveAcc.id, currentYear, currentPeriod).catch(() => null)
    ]);

    const { statementLines, bookMovements } = buildBankReconciliationViewRows({
      allMappedLines,
      allPolizas,
      n1MatchedIds: n1Map.matchedIds,
      n1MovsByLineId: n1Map.byLineId,
      accountId: effectiveAcc.id,
      accountCode: effectiveAcc.code,
      currentYear,
      currentPeriod
    });
    const totalDepositosBanco = fromCents(sumCents(statementLines.map((l) => l.abonoBanco)));
    const totalRetirosBanco = fromCents(sumCents(statementLines.map((l) => l.cargoBanco)));

    return {
      account: effectiveAcc,
      ejercicio: currentYear,
      periodo: currentPeriod,
      statementLines,
      bookMovements,
      summary: {
        saldoInicialLibros: effectiveAcc.initialBalanceComputed,
        saldoFinalLibros: effectiveAcc.finalBalance,
        totalDepositosBanco,
        totalRetirosBanco,
        movimientosConciliados: statementLines.filter((s) => s.matchedMovementId).length,
        movimientosPendientesBanco: statementLines.filter((s) => !s.matchedMovementId).length,
        movimientosPendientesLibros: bookMovements.filter((b) => !b.isMatched).length,
        saldoBancoCierre
      }
    };
  },

  async addBankStatementLines(payload: {
    companyId: string;
    accountId: string;
    lines: Array<{
      fecha: string;
      referencia: string;
      descripcion: string;
      cargoBanco: number;
      abonoBanco: number;
    }>;
  }): Promise<BankReconciliationResponse> {
    if (!supabase) throw new Error('Supabase no disponible');
    const periodPairs = new Set<string>(
      payload.lines.map((l) => {
        const { year, month } = parseCalendarDate(l.fecha);
        return `${year}:${month}`;
      })
    );
    for (const pair of periodPairs) {
      const [yStr, pStr] = pair.split(':');
      await assertSupabasePeriodOpen(payload.companyId, Number(yStr) || 2026, Number(pStr) || 10);
    }

    const periodFilter = Array.from(periodPairs)
      .map((pair) => {
        const [yStr, pStr] = pair.split(':');
        return `and(ejercicio.eq.${Number(yStr) || 2026},periodo.eq.${Number(pStr) || 10})`;
      })
      .join(',');
    const existingLines = periodPairs.size === 0
      ? []
      : await fetchAllRows(async (from, to) => {
          let q = getRequiredSupabase()
            .from('bank_statement_lines')
            .select('id, fecha, referencia, descripcion, cargo_banco, abono_banco')
            .eq('company_id', payload.companyId)
            .eq('account_id', payload.accountId);
          if (periodPairs.size <= 24 && periodFilter) q = q.or(periodFilter);
          return q.order('id', { ascending: true }).range(from, to);
        });

    const dedupedLines = deduplicateBankLinesByOccurrence(payload.lines, existingLines);
    const toInsert = dedupedLines.map((l) => {
      const { cargo, abono } = validateSupabaseBankLineAmounts(l.cargoBanco, l.abonoBanco);
      const { year, month } = parseCalendarDate(l.fecha);
      return {
        id: `bank_${crypto.randomUUID().slice(0, 12)}`,
        company_id: payload.companyId,
        account_id: payload.accountId,
        fecha: l.fecha,
        ejercicio: year,
        periodo: month,
        referencia: l.referencia,
        descripcion: l.descripcion,
        cargo_banco: cargo,
        abono_banco: abono
      };
    });

    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from('bank_statement_lines').insert(toInsert);
      if (insErr) throw new Error(insErr.message);
    }
    const targetPeriod = payload.lines[0] ? parseCalendarDate(payload.lines[0].fecha) : undefined;
    return this.getBankReconciliation(payload.companyId, payload.accountId, targetPeriod?.year, targetPeriod?.month);
  },
};
