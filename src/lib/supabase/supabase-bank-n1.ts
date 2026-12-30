import type { BankNmApplyItem } from '../data-client-payloads.types';
import { getRequiredSupabase } from '../supabase';
import type { BankN1ApplyItem, BankN1ApplyResponse, BankN1MatchProposal } from '../../shared/types/bank-n1.types';
import { supabaseBank } from './supabase-bank';
import { validateBankNmMatchGroup } from '../../shared/engine/bank-reconciliation-validation.engine';
import { fetchAllMatchedMovementIdsAcrossPeriods, fetchVerifiedMovementsForCompany } from './supabase-bank-validation';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { fetchMatches, proposeBankN1Matches } from './supabase-bank-proposals';
import { importBankPdfLines, extractBankPdfStatement } from './supabase-bank-pdf';

export type { BankNmApplyItem };

export { validateBankNmMatchGroup };

export const supabaseBankN1 = {
  extractBankPdfStatement,
  proposeBankN1Matches,

  async applyBankN1Matches(
    companyId: string,
    accountId: string,
    items: ReadonlyArray<BankN1ApplyItem | BankN1MatchProposal>,
    year?: number,
    period?: number
  ): Promise<BankN1ApplyResponse> {
    const nmItems: BankNmApplyItem[] = items.map((item) => ({
      bankLineIds: [item.bankLineId],
      movementIds: 'movementIds' in item ? item.movementIds : item.movements.map((m) => m.movementId)
    }));
    return this.applyBankNmMatches(companyId, accountId, nmItems, year, period);
  },

  async applyBankNmMatches(
    companyId: string,
    accountId: string,
    items: ReadonlyArray<BankNmApplyItem>,
    year?: number,
    period?: number
  ): Promise<BankN1ApplyResponse> {
    const supabase = getRequiredSupabase();
    const comp = (await supabaseCompaniesAndAccounts.getCompanies()).find((c) => c.id === companyId);
    const effY = year || comp?.currentYear || 2026;
    const effP = period || comp?.currentPeriod || 10;
    await assertSupabasePeriodOpen(companyId, effY, effP);

    const allRequestedMovIds = items.flatMap((item) => item.movementIds);
    const [recon, allMatchedMovIds, verifiedMovs] = await Promise.all([
      supabaseBank.getBankReconciliation(companyId, accountId, effY, effP),
      fetchAllMatchedMovementIdsAcrossPeriods(companyId),
      fetchVerifiedMovementsForCompany(companyId, allRequestedMovIds)
    ]);
    const lineById = new Map(recon.statementLines.map((l) => [l.id, l]));
    const bookById = new Map(recon.bookMovements.map((b) => [b.movementId, b]));
    for (const b of recon.bookMovements) {
      if (b.isMatched) allMatchedMovIds.add(b.movementId);
    }

    const newlyMatchedLineIds = new Set<string>();
    const newlyMatchedMovIds = new Set<string>();
    const matchedLineIds: string[] = [];
    const validatedGroups: Array<{
      uniqueLineIds: string[];
      uniqueMovIds: string[];
      resolvedLines: NonNullable<ReturnType<typeof lineById.get>>[];
      resolvedMovs: Array<{ movementId: string; polizaId: string; accountId: string; cargo: number; abono: number; isMatched?: boolean }>;
    }> = [];

    for (const item of items) {
      const uniqueLineIds = [...new Set(item.bankLineIds.filter(Boolean))];
      const uniqueMovIds = [...new Set(item.movementIds.filter(Boolean))];
      if (uniqueLineIds.some((id) => newlyMatchedLineIds.has(id))) continue;
      if (uniqueMovIds.some((id) => allMatchedMovIds.has(id) || newlyMatchedMovIds.has(id))) continue;

      const resolvedLines = uniqueLineIds.map((id) => lineById.get(id)).filter((l): l is NonNullable<typeof l> => Boolean(l));
      const resolvedMovs = uniqueMovIds
        .map((id) => {
          const v = verifiedMovs.get(id);
          const b = bookById.get(id);
          return v ? { movementId: id, polizaId: v.polizaId, accountId: v.accountId, cargo: v.cargo, abono: v.abono, ejercicio: v.ejercicio, periodo: v.periodo, isMatched: b?.isMatched } : null;
        })
        .filter((m): m is NonNullable<typeof m> => Boolean(m));

      if (resolvedLines.length !== uniqueLineIds.length || resolvedMovs.length !== uniqueMovIds.length) continue;
      const check = validateBankNmMatchGroup({ lines: resolvedLines, movements: resolvedMovs, accountId });
      if (!check.ok) continue;

      for (const line of resolvedLines) {
        await assertSupabasePeriodOpen(companyId, line.ejercicio, line.periodo);
      }
      for (const mov of resolvedMovs) {
        if (mov.ejercicio && mov.periodo) await assertSupabasePeriodOpen(companyId, mov.ejercicio, mov.periodo);
      }

      validatedGroups.push({ uniqueLineIds, uniqueMovIds, resolvedLines, resolvedMovs });
      for (const id of uniqueLineIds) newlyMatchedLineIds.add(id);
      for (const id of uniqueMovIds) newlyMatchedMovIds.add(id);
    }

    if (validatedGroups.length > 0 && typeof supabase.rpc === 'function') {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('apply_bank_nm_matches_atomic', {
        p_company_id: companyId,
        p_pairs: validatedGroups.map((g) => ({ bankLineIds: g.uniqueLineIds, movementIds: g.uniqueMovIds }))
      });
      if (!rpcErr && rpcData && typeof rpcData === 'object') {
        const rpcMatched = Array.isArray((rpcData as { matchedLineIds?: unknown[] }).matchedLineIds)
          ? (rpcData as { matchedLineIds: unknown[] }).matchedLineIds.map(String)
          : [];
        return {
          appliedCount: Number((rpcData as { appliedCount?: number }).appliedCount ?? rpcMatched.length),
          matchedLineIds: rpcMatched,
          matches: await fetchMatches(companyId),
          reconciliation: await supabaseBank.getBankReconciliation(companyId, accountId, effY, effP)
        };
      }
      if (rpcErr && !/42883|PGRST202|does not exist|Could not find the function/i.test(rpcErr.message || '')) {
        throw new Error(rpcErr.message);
      }
    }

    for (const { uniqueLineIds, resolvedLines, resolvedMovs } of validatedGroups) {
      const primaryMovId = resolvedMovs[0]!.movementId;
      const { data: lockedRows, error: updErr } = await supabase
        .from('bank_statement_lines')
        .update({ matched_movement_id: primaryMovId })
        .in('id', uniqueLineIds)
        .eq('company_id', companyId)
        .is('matched_movement_id', null)
        .select('id');
      if (updErr) throw new Error(updErr.message);
      if (!lockedRows || lockedRows.length !== uniqueLineIds.length) {
        if (lockedRows && lockedRows.length > 0) {
          const claimedIds = lockedRows.map((r: { id: string }) => r.id);
          await supabase
            .from('bank_statement_lines')
            .update({ matched_movement_id: null })
            .in('id', claimedIds)
            .eq('company_id', companyId)
            .eq('matched_movement_id', primaryMovId);
        }
        continue;
      }

      const rowsToInsert =
        uniqueLineIds.length === 1
          ? resolvedMovs.map((mov) => ({
              id: `bsm_${crypto.randomUUID().slice(0, 12)}`,
              company_id: companyId,
              bank_line_id: uniqueLineIds[0]!,
              movement_id: mov.movementId,
              poliza_id: mov.polizaId,
              matched_amount: Math.max(mov.cargo, mov.abono)
            }))
          : [
              ...resolvedLines.map((line) => ({
                id: `bsm_${crypto.randomUUID().slice(0, 12)}`,
                company_id: companyId,
                bank_line_id: line.id,
                movement_id: primaryMovId,
                poliza_id: resolvedMovs[0]!.polizaId,
                matched_amount: Math.max(line.cargoBanco, line.abonoBanco)
              })),
              ...resolvedMovs.slice(1).map((mov) => ({
                id: `bsm_${crypto.randomUUID().slice(0, 12)}`,
                company_id: companyId,
                bank_line_id: uniqueLineIds[0]!,
                movement_id: mov.movementId,
                poliza_id: mov.polizaId,
                matched_amount: 0
              }))
            ];

      const { error: insErr } = await supabase
        .from('bank_statement_matches')
        .upsert(rowsToInsert, { onConflict: 'bank_line_id,movement_id' });
      if (insErr) {
        await supabase
          .from('bank_statement_lines')
          .update({ matched_movement_id: null })
          .in('id', uniqueLineIds)
          .eq('company_id', companyId)
          .eq('matched_movement_id', primaryMovId);
        throw new Error(insErr.message);
      }

      for (const id of uniqueLineIds) matchedLineIds.push(id);
    }

    return {
      appliedCount: matchedLineIds.length,
      matchedLineIds,
      matches: await fetchMatches(companyId),
      reconciliation: await supabaseBank.getBankReconciliation(companyId, accountId, effY, effP)
    };
  },

  importBankPdfLines,
};
