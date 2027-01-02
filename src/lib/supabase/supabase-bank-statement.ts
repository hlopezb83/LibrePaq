import type { IncomingBankCsvLine } from '../../shared/engine/bank-statement-import';
import { isBankAccount } from '../../shared/bank-registry';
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
import { bankLineIsCovered } from '../../shared/engine/bank-reconciliation-validation.engine';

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
    // Admitir consulta histórica de suspendidas, sin inventar un auxiliar si falta la cuenta.
    const effectiveAcc = accounts.find(a => a.id === accountId && a.companyId === companyId && a.isAffectable && isBankAccount(a));
    if (!effectiveAcc) throw Error('Selecciona una cuenta bancaria de esta empresa.');

    const lines = await fetchAllRows(async (from, to) => {
      const query = getRequiredSupabase()
        .from('bank_statement_lines')
        .select('*')
        .eq('company_id', companyId)
        .lte('ejercicio', currentYear);

      return query.eq('account_id', effectiveAcc.id).order('fecha', { ascending: true }).order('id', { ascending: true }).range(from, to);
    });

    const allMappedLines = lines
      .map((l) => mapBankStatementLine(l as Record<string, unknown>, effectiveAcc.id))
      .filter((l) => isOnOrBeforeCutoff(l.ejercicio, l.periodo, currentYear!, currentPeriod!));

    const legacyLineIds = new Set(allMappedLines.filter(l => Boolean(l.matchedMovementId)).map(l => l.id));
    const allLineIds = effectiveAcc.currency === 'USD' ? new Set(allMappedLines.map(l => l.id)) : legacyLineIds;
    const [n1Map, allPolizas, saldoBancoCierre] = await Promise.all([
      fetchActiveN1MatchedMap(companyId, allLineIds, legacyLineIds),
      fetchPolizasUpToCutoffForBank(companyId, currentYear, currentPeriod, effectiveAcc),
      fetchBankClosureBalance(companyId, effectiveAcc.id, currentYear, currentPeriod).catch(() => null)
    ]);

    const { statementLines, bookMovements } = buildBankReconciliationViewRows({
      allMappedLines: allMappedLines.map(line => {
        const usdApplied = n1Map.usdByLineId.get(line.id);
        return usdApplied === undefined ? line : { ...line, usdApplied };
      }),
      allPolizas,
      n1MatchedIds: n1Map.matchedIds,
      n1MovsByLineId: n1Map.byLineId,
      accountId: effectiveAcc.id,
      currentYear,
      currentPeriod
    });
    const totalDepositosBanco = fromCents(sumCents(statementLines.map((l) => l.abonoBanco)));
    const totalRetirosBanco = fromCents(sumCents(statementLines.map((l) => l.cargoBanco)));

    return {
      account: effectiveAcc,
      ejercicio: currentYear,
      periodo: currentPeriod,
      statementLines: statementLines.map(line => ({ ...line, currency: effectiveAcc.currency })),
      bookMovements,
      summary: {
        saldoInicialLibros: effectiveAcc.initialBalanceComputed,
        saldoFinalLibros: effectiveAcc.finalBalance,
        totalDepositosBanco,
        totalRetirosBanco,
        movimientosConciliados: statementLines.filter(bankLineIsCovered).length,
        movimientosPendientesBanco: statementLines.filter(s => !bankLineIsCovered(s)).length,
        movimientosPendientesLibros: bookMovements.filter((b) => !b.isMatched).length,
        saldoBancoCierre
      }
    };
  },

  async addBankStatementLines(payload: {
    companyId: string;
    accountId: string;
    lines: IncomingBankCsvLine[];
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
