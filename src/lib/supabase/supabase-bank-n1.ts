import { getRequiredSupabase } from '../supabase';
import { findManyToOneBankMatches } from '../../shared/engine/bank-n1-matcher';
import type { BankReconciliationResponse } from '../../shared/types/fiscal.types';
import type {
  BankN1ApplyItem,
  BankN1ApplyResponse,
  BankN1MatchProposal,
  BankN1MatchRecord,
  BankN1ProposeResponse,
  ExtractBankPdfResponse
} from '../../shared/types/bank-n1.types';
import type { ImportBankPdfLineInput } from '../api/bank-n1.api';
import { supabaseBank } from './supabase-bank';
import {
  checkBankMovementSignCompatibility,
  fetchAllMatchedMovementIdsAcrossPeriods,
  fetchVerifiedMovementsForCompany
} from './supabase-bank-validation';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { fetchAllRows } from './supabase-pagination';
import { assertSupabasePeriodOpen } from './supabase-polizas';

function mapSupabaseMatch(r: Record<string, unknown>): BankN1MatchRecord {
  return {
    id: String(r.id),
    companyId: String(r.company_id),
    bankLineId: String(r.bank_line_id),
    movementId: String(r.movement_id),
    polizaId: String(r.poliza_id),
    matchedAmount: Number(r.matched_amount || 0),
    createdAt: String(r.created_at || '')
  };
}

async function fetchMatches(companyId: string): Promise<BankN1MatchRecord[]> {
  const rows = await fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('bank_statement_matches')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
  );
  return rows.map((r) => mapSupabaseMatch(r as Record<string, unknown>));
}

export interface BankNmApplyItem {
  bankLineIds: string[];
  movementIds: string[];
}

export function validateBankNmMatchGroup(params: {
  lines: ReadonlyArray<{ id: string; accountId: string; cargoBanco: number; abonoBanco: number; matchedMovementId?: string | null; ejercicio: number; periodo: number }>;
  movements: ReadonlyArray<{ movementId: string; polizaId: string; accountId: string; cargo: number; abono: number; isMatched?: boolean }>;
  accountId: string;
  toleranceCents?: number;
}): { ok: boolean; direction?: 'DEPOSIT' | 'WITHDRAWAL'; totalBankCents: number; totalMovCents: number; reason?: string } {
  const { lines, movements, accountId, toleranceCents = 5 } = params;
  if (lines.length === 0 || movements.length === 0 || (lines.length < 2 && movements.length < 2)) {
    return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Se requieren al menos 2 líneas o 2 movimientos.' };
  }
  let direction: 'DEPOSIT' | 'WITHDRAWAL' | undefined;
  let totalBankCents = 0;
  for (const line of lines) {
    if (line.accountId !== accountId || line.matchedMovementId) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Línea bancaria inválida o ya conciliada.' };
    }
    const sign = checkBankMovementSignCompatibility({
      cargoBanco: line.cargoBanco,
      abonoBanco: line.abonoBanco,
      cargoContable: line.abonoBanco > 0 ? 1 : 0,
      abonoContable: line.cargoBanco > 0 ? 1 : 0
    });
    if (!sign.direction || sign.bankAmountCents <= 0) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Importe bancario inválido.' };
    }
    if (direction && direction !== sign.direction) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Las líneas bancarias deben tener el mismo sentido (solo cargos o solo abonos).' };
    }
    direction = sign.direction;
    totalBankCents += sign.bankAmountCents;
  }

  let totalMovCents = 0;
  const refLine = lines[0]!;
  for (const mov of movements) {
    if (mov.accountId !== accountId || mov.isMatched) {
      return { ok: false, direction, totalBankCents, totalMovCents: 0, reason: 'Movimiento contable inválido o ya conciliado.' };
    }
    const signCheck = checkBankMovementSignCompatibility({
      cargoBanco: refLine.cargoBanco,
      abonoBanco: refLine.abonoBanco,
      cargoContable: mov.cargo,
      abonoContable: mov.abono
    });
    if (!signCheck.compatible || signCheck.bookAmountCents <= 0) {
      return { ok: false, direction, totalBankCents, totalMovCents: 0, reason: 'Signo contable incompatible con la línea bancaria.' };
    }
    totalMovCents += signCheck.bookAmountCents;
  }

  if (Math.abs(totalMovCents - totalBankCents) > toleranceCents) {
    return { ok: false, direction, totalBankCents, totalMovCents, reason: 'La diferencia excede la tolerancia de ±$0.05.' };
  }
  return { ok: true, direction, totalBankCents, totalMovCents };
}

export const supabaseBankN1 = {
  async extractBankPdfStatement(
    companyId: string,
    data: string,
    mimeType = 'application/pdf'
  ): Promise<ExtractBankPdfResponse> {
    const { data: resData, error } = await getRequiredSupabase().functions.invoke<ExtractBankPdfResponse>(
      'extract-bank-statement',
      { body: { companyId, data, mimeType } }
    );
    if (error) {
      return {
        ok: false,
        code: 'AI_UNAVAILABLE',
        error: error instanceof Error ? error.message : 'Error invocando extract-bank-statement'
      };
    }
    return resData ?? { ok: false, code: 'AI_UNAVAILABLE' };
  },

  async proposeBankN1Matches(
    companyId: string,
    accountId: string,
    year?: number,
    period?: number,
    maxGroupSize = 5,
    toleranceCents = 5
  ): Promise<BankN1ProposeResponse> {
    const [recon, matches, allMatchedMovIds] = await Promise.all([
      supabaseBank.getBankReconciliation(companyId, accountId, year, period),
      fetchMatches(companyId),
      fetchAllMatchedMovementIdsAcrossPeriods(companyId)
    ]);
    const books = recon.bookMovements.map((b) => ({
      ...b,
      isMatched: b.isMatched || allMatchedMovIds.has(b.movementId)
    }));
    const proposals = findManyToOneBankMatches(recon.statementLines, books, maxGroupSize, toleranceCents);
    return { proposals, matches };
  },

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

  async importBankPdfLines(
    companyId: string,
    accountId: string,
    lines: ReadonlyArray<ImportBankPdfLineInput>
  ): Promise<BankReconciliationResponse> {
    return supabaseBank.addBankStatementLines({
      companyId,
      accountId,
      lines: lines.map((l) => ({
        fecha: l.fecha,
        referencia: l.referencia || 'MOV-BANCO',
        descripcion: l.descripcion || 'Movimiento PDF bancario',
        cargoBanco: Number(l.cargoBanco ?? l.cargo ?? 0),
        abonoBanco: Number(l.abonoBanco ?? l.abono ?? 0)
      }))
    });
  }
};
