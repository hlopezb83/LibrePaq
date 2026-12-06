import { assertAccountingInvariant, fromCents, toCents } from '../../shared/accounting-engine';
import type { BankReconciliationResponse } from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import { db } from '../connection';
import { getBankReconciliation } from './bank.repo';
import { ensureBankN1MatchesTable, listBankN1MatchesRepo } from './bank-n1.repo';
import { collectAllMatchedMovementIdsSqlite, isCompatibleBankMovementSign } from './bank-reconciliation-helpers';
import { assertPeriodOpen } from './period-locks.repo';

export interface ManyToManyMatchInputItem {
  bankLineIds: string[];
  movementIds: string[];
}

export function applyManyToManyMatchesRepo(params: {
  companyId: string;
  accountId: string;
  items: readonly ManyToManyMatchInputItem[];
  year: number;
  period: number;
}): {
  appliedCount: number;
  matchedLineIds: string[];
  matches: BankN1MatchRecord[];
  reconciliation: BankReconciliationResponse | null;
} | null {
  const { companyId, accountId, items, year, period } = params;
  ensureBankN1MatchesTable(db);
  assertPeriodOpen(companyId, year, period);
  const recon = getBankReconciliation(companyId, accountId, year, period);
  if (!recon) return null;

  const matchedLineIds: string[] = [];
  const globallyMatchedMovIds = collectAllMatchedMovementIdsSqlite(db, companyId);
  const selectLine = db.prepare(
    'SELECT id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id FROM bank_statement_lines WHERE id = ? AND company_id = ? AND account_id = ?'
  );
  const selectMov = db.prepare(`
    SELECT m.id as movement_id, m.poliza_id, m.cargo, m.abono, p.ejercicio, p.periodo
    FROM poliza_movements m INNER JOIN polizas p ON p.id = m.poliza_id
    WHERE m.id = ? AND p.company_id = ? AND m.account_id = ?
  `);
  const updLine = db.prepare(
    'UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ? AND company_id = ? AND matched_movement_id IS NULL'
  );
  const insMatch = db.prepare(`
    INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(bank_line_id, movement_id) DO UPDATE SET
      poliza_id = excluded.poliza_id, matched_amount = excluded.matched_amount, created_at = datetime('now')
  `);

  db.transaction(() => {
    for (const item of items) {
      const lineIds = [...new Set((item.bankLineIds || []).filter(Boolean))];
      const movIds = [...new Set((item.movementIds || []).filter(Boolean))];
      if (lineIds.length === 0 || movIds.length === 0 || (lineIds.length < 2 && movIds.length < 2)) continue;
      const lines = lineIds
        .map((id) => selectLine.get(id, companyId, accountId) as {
          id: string; ejercicio: number; periodo: number; cargo_banco: number; abono_banco: number; matched_movement_id: string | null;
        } | null)
        .filter((l): l is {
          id: string; ejercicio: number; periodo: number; cargo_banco: number; abono_banco: number; matched_movement_id: string | null;
        } => Boolean(l && !l.matched_movement_id));
      if (lines.length !== lineIds.length) continue;

      let pairDir: 'DEPOSIT' | 'WITHDRAWAL' | null = null;
      let bankCents = 0;
      for (const l of lines) {
        assertPeriodOpen(companyId, Number(l.ejercicio), Number(l.periodo));
        const cCents = toCents(Number(l.cargo_banco));
        const aCents = toCents(Number(l.abono_banco));
        assertAccountingInvariant(
          (aCents > 0 && cCents === 0) || (cCents > 0 && aCents === 0),
          'INVALID_BANK_AMOUNT',
          `La línea bancaria ${l.id} no tiene un importe válido en un solo sentido.`
        );
        const lineDir: 'DEPOSIT' | 'WITHDRAWAL' = aCents > 0 ? 'DEPOSIT' : 'WITHDRAWAL';
        assertAccountingInvariant(
          pairDir === null || pairDir === lineDir,
          'DIRECTION_MISMATCH',
          'Todas las líneas bancarias del grupo deben tener el mismo sentido (solo depósito o solo retiro).'
        );
        pairDir = lineDir;
        bankCents += aCents > 0 ? aCents : cCents;
      }

      const movs: Array<{ movementId: string; polizaId: string; amount: number; cents: number }> = [];
      let ok = true;
      const ref = lines[0]!;
      for (const mId of movIds) {
        if (globallyMatchedMovIds.has(mId)) { ok = false; break; }
        const mr = selectMov.get(mId, companyId, accountId) as {
          movement_id: string; poliza_id: string; cargo: number; abono: number; ejercicio: number; periodo: number;
        } | null;
        if (!mr) { ok = false; break; }
        assertPeriodOpen(companyId, Number(mr.ejercicio), Number(mr.periodo));
        const sc = isCompatibleBankMovementSign({
          cargoBanco: Number(ref.cargo_banco), abonoBanco: Number(ref.abono_banco),
          cargoContable: Number(mr.cargo), abonoContable: Number(mr.abono)
        });
        if (!sc.compatible || sc.bookAmountCents <= 0) { ok = false; break; }
        movs.push({ movementId: mr.movement_id, polizaId: mr.poliza_id, amount: fromCents(sc.bookAmountCents), cents: sc.bookAmountCents });
      }
      if (!ok || movs.length !== movIds.length) continue;
      const movCents = movs.reduce((s, m) => s + m.cents, 0);
      if (Math.abs(movCents - bankCents) > 5) continue;

      const primaryMov = movs[0]!;
      let claimed = 0;
      for (const l of lines) claimed += updLine.run(primaryMov.movementId, l.id, companyId).changes;
      if (claimed !== lines.length) throw new Error('CONCURRENT_MATCH_CONFLICT');
      if (lines.length === 1) {
        for (const m of movs) {
          insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, companyId, lines[0]!.id, m.movementId, m.polizaId, m.amount);
          globallyMatchedMovIds.add(m.movementId);
        }
        matchedLineIds.push(lines[0]!.id);
      } else {
        for (const l of lines) {
          const amt = fromCents(Math.max(toCents(Number(l.cargo_banco)), toCents(Number(l.abono_banco))));
          insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, companyId, l.id, primaryMov.movementId, primaryMov.polizaId, amt);
          matchedLineIds.push(l.id);
        }
        for (const m of movs.slice(1)) {
          insMatch.run(`bsm_${crypto.randomUUID().slice(0, 12)}`, companyId, lines[0]!.id, m.movementId, m.polizaId, 0);
          globallyMatchedMovIds.add(m.movementId);
        }
        globallyMatchedMovIds.add(primaryMov.movementId);
      }
    }
  })();

  return {
    appliedCount: matchedLineIds.length,
    matchedLineIds,
    matches: listBankN1MatchesRepo(companyId),
    reconciliation: getBankReconciliation(companyId, accountId, year, period)
  };
}
