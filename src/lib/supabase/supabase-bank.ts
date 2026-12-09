import { getRequiredSupabase, supabase } from '../supabase';
import {
  buildBankLinePolizaPlan,
  type BankCounterLineInput
} from '../../shared/engine/bank-poliza-plan.engine';
import { fromCents, sumCents } from '../../shared/engine/invariants-and-math';
import { parseCalendarDate } from '../../shared/date-utils';
import { findBankReconciliationMatches } from '../../shared/engine/bank-reconciliation.engine';
import type { BankReconciliationResponse } from '../../shared/types';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { isOnOrBeforeCutoff } from '../../shared/engine/bank-line-dedup';
import { assertSupabasePeriodOpen, supabasePolizas } from './supabase-polizas';
import {
  buildBankReconciliationViewRows,
  deduplicateBankLinesByOccurrence,
  fetchActiveN1MatchedMap,
  fetchBankClosureBalance,
  fetchPolizasUpToCutoffForBank,
  mapBankStatementLine,
  upsertBankClosureBalance
} from './supabase-bank-helpers';
import {
  executeManualBankMatch,
  fetchAllMatchedMovementIdsAcrossPeriods,
  validateSupabaseBankLineAmounts
} from './supabase-bank-validation';
import {
  executeDeleteBankStatementLine,
  executeUnmatchBankLine
} from './supabase-bank-unmatch';

export const supabaseBank = {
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
      fetchPolizasUpToCutoffForBank(companyId, currentYear, currentPeriod),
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

  async autoMatchBankReconciliation(
    companyId: string, accountId: string, year?: number, period?: number
  ): Promise<{ matchedCount: number; reconciliation: BankReconciliationResponse }> {
    const comp = (await supabaseCompaniesAndAccounts.getCompanies()).find((c) => c.id === companyId);
    const effY = year || comp?.currentYear || 2026;
    const effP = period || comp?.currentPeriod || 10;
    await assertSupabasePeriodOpen(companyId, effY, effP);
    const current = await this.getBankReconciliation(companyId, accountId, effY, effP);
    if (!supabase) return { matchedCount: 0, reconciliation: current };

    const { data: lockRows, error: lockErr } = await supabase
      .from('period_locks')
      .select('ejercicio, periodo')
      .eq('company_id', companyId)
      .eq('is_locked', true);
    if (lockErr) throw new Error(lockErr.message);
    const lockedPeriods = new Set(
      (lockRows ?? []).map((r) => `${Number(r.ejercicio)}:${Number(r.periodo)}`)
    );
    const isPeriodLocked = (y: number, p: number) => lockedPeriods.has(`${y}:${p}`);

    const allMatchedIds = await fetchAllMatchedMovementIdsAcrossPeriods(companyId);
    const polizaPeriodMap = new Map<string, { ejercicio: number; periodo: number }>();
    const uniquePolizaIds = [...new Set(current.bookMovements.map((b) => b.polizaId).filter(Boolean))];
    for (const chunk of chunkArray(uniquePolizaIds, 200)) {
      const { data: polRows, error: polErr } = await supabase
        .from('polizas')
        .select('id, ejercicio, periodo')
        .eq('company_id', companyId)
        .in('id', chunk);
      if (polErr) throw new Error(polErr.message);
      for (const pr of (polRows ?? []) as Array<{ id?: unknown; ejercicio?: unknown; periodo?: unknown }>) {
        if (pr.id && pr.ejercicio != null && pr.periodo != null) {
          polizaPeriodMap.set(String(pr.id), { ejercicio: Number(pr.ejercicio), periodo: Number(pr.periodo) });
        }
      }
    }
    const availableBooks = current.bookMovements
      .filter((b) => {
        const polPeriod = polizaPeriodMap.get(b.polizaId);
        if (polPeriod) return !isPeriodLocked(polPeriod.ejercicio, polPeriod.periodo);
        const fallback = parseCalendarDate(b.fecha, effY, effP);
        return !isPeriodLocked(fallback.year, fallback.month);
      })
      .map((b) => ({
        ...b,
        isMatched: b.isMatched || allMatchedIds.has(b.movementId)
      }));
    const openStatementLines = current.statementLines.filter((l) => {
      const fallback = parseCalendarDate(l.fecha, effY, effP);
      return !isPeriodLocked(l.ejercicio || fallback.year, l.periodo || fallback.month);
    });
    const pairs = findBankReconciliationMatches(openStatementLines, availableBooks);
    let applied = 0;
    for (const pair of pairs) {
      if (allMatchedIds.has(pair.movementId)) continue;
      const { data: claimed, error: updErr } = await supabase
        .from('bank_statement_lines')
        .update({ matched_movement_id: pair.movementId })
        .eq('id', pair.statementLineId)
        .eq('company_id', companyId)
        .is('matched_movement_id', null)
        .select('id');
      if (updErr) throw new Error(updErr.message);
      if (!claimed || claimed.length === 0) continue;
      allMatchedIds.add(pair.movementId);
      applied += 1;
    }

    const updated = await this.getBankReconciliation(companyId, accountId, effY, effP);
    return { matchedCount: applied, reconciliation: updated };
  },

  async manualMatchBankLine(
    lineId: string, movementId: string
  ): Promise<{ matched: boolean; reconciliation: BankReconciliationResponse }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { companyId, accountId, lineYear, linePeriod } = await executeManualBankMatch(lineId, movementId);
    const reconciliation = await this.getBankReconciliation(companyId, accountId, lineYear, linePeriod);
    return { matched: true, reconciliation };
  },

  async deleteBankStatementLine(
    lineId: string
  ): Promise<{ deleted: boolean; reconciliation: BankReconciliationResponse }> {
    const { companyId, accountId, lineYear, linePeriod } = await executeDeleteBankStatementLine(lineId);
    const reconciliation = await this.getBankReconciliation(companyId, accountId, lineYear, linePeriod);
    return { deleted: true, reconciliation };
  },

  async unmatchBankLine(
    lineId: string
  ): Promise<{ unmatched: boolean; reconciliation: BankReconciliationResponse }> {
    const { companyId, accountId, lineYear, linePeriod } = await executeUnmatchBankLine(lineId);
    const reconciliation = await this.getBankReconciliation(companyId, accountId, lineYear, linePeriod);
    return { unmatched: true, reconciliation };
  },

  async createPolizaFromBankLine(
    lineId: string,
    options?: { counterAccountCode?: string; desglosarIva?: boolean; counterLines?: ReadonlyArray<BankCounterLineInput> }
  ): Promise<{ createdPolizaId: string; reconciliation: BankReconciliationResponse }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data: bLine, error: fetchErr } = await supabase
      .from('bank_statement_lines').select('*').eq('id', lineId).maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!bLine) throw new Error('Movimiento bancario no encontrado');
    if (bLine.matched_movement_id) throw new Error('El movimiento ya se encuentra conciliado');

    const companyId = String(bLine.company_id);
    const accountId = String(bLine.account_id);
    const ejercicio = Number(bLine.ejercicio) || 2026;
    const periodo = Number(bLine.periodo) || 10;
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);

    const accounts = await supabaseCompaniesAndAccounts.getAccounts(companyId, ejercicio, periodo);
    const plan = buildBankLinePolizaPlan({
      accounts,
      accountId,
      cargoBanco: Number(bLine.cargo_banco),
      abonoBanco: Number(bLine.abono_banco),
      referencia: String(bLine.referencia || ''),
      descripcion: String(bLine.descripcion || ''),
      desglosarIva: options?.desglosarIva,
      counterAccountCode: options?.counterAccountCode,
      counterLines: options?.counterLines
    });

    const poliza = await supabasePolizas.createPoliza({
      companyId,
      tipo: plan.tipo,
      fecha: String(bLine.fecha),
      ejercicio,
      periodo,
      concepto: String(bLine.descripcion || 'Póliza generada desde estado de cuenta bancario'),
      cfdiUuid: null,
      movements: plan.movements.map((m) => ({
        accountId: m.accountId, referencia: m.referencia, concepto: m.concepto, cargo: m.cargo, abono: m.abono
      }))
    });

    const bankMov = poliza.movements.find((m) => m.accountId === plan.bankAcc.id);
    if (bankMov) {
      const { data: claimed, error: updErr } = await supabase
        .from('bank_statement_lines')
        .update({ matched_movement_id: bankMov.id })
        .eq('id', lineId)
        .eq('company_id', companyId)
        .is('matched_movement_id', null)
        .select('id');
      if (updErr || !claimed || claimed.length === 0) {
        await supabasePolizas.deletePoliza(poliza.id).catch(() => {});
        throw new Error(updErr?.message || 'El movimiento bancario ya fue conciliado concurrentemente.');
      }
    }

    const reconciliation = await this.getBankReconciliation(companyId, accountId, ejercicio, periodo);
    return { createdPolizaId: poliza.id, reconciliation };
  },

  async saveBankClosureBalance(
    companyId: string, accountId: string, ejercicio: number, periodo: number, saldoBancoCierre: number
  ): Promise<void> {
    if (!supabase) return;
    await assertSupabasePeriodOpen(companyId, ejercicio, periodo);
    await upsertBankClosureBalance(companyId, accountId, ejercicio, periodo, saldoBancoCierre);
  }
};
