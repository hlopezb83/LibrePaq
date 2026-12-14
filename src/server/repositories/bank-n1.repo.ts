import { db } from '../connection';
import { fromCents } from '../../shared/accounting-engine';
import type { BankN1ApplyItem, BankN1ApplyResponse, BankN1MatchProposal } from '../../shared/types/bank-n1.types';
import { getBankReconciliation } from './bank-reconciliation-read';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { collectAllMatchedMovementIdsSqlite, isCompatibleBankMovementSign } from './bank-reconciliation-helpers';
import { ensureBankN1MatchesTable, listBankN1MatchesRepo } from './bank-n1-history';
export { ensureBankN1MatchesTable, listBankN1MatchesRepo } from './bank-n1-history';
export { proposeManyToOneMatchesRepo } from './bank-n1-proposals';

export function applyManyToOneMatchesRepo(
  companyId: string,
  accountId: string,
  items: ReadonlyArray<BankN1ApplyItem | BankN1MatchProposal>,
  year?: number,
  period?: number,
  actor?: { userId?: string | null; userEmail?: string | null }
): BankN1ApplyResponse | null {
  ensureBankN1MatchesTable(db);
  const company = getCompanyById(companyId, actor?.userId, actor?.userEmail);
  if (!company) return null;

  const effectiveYear = year || company.currentYear;
  const effectivePeriod = period || company.currentPeriod;
  assertPeriodOpen(companyId, effectiveYear, effectivePeriod);

  const selectLineStmt = db.prepare(
    'SELECT id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id FROM bank_statement_lines WHERE id = ? AND company_id = ? AND account_id = ?'
  );
  const selectMovStmt = db.prepare(`
    SELECT m.id as movement_id, m.poliza_id, m.cargo, m.abono, p.ejercicio, p.periodo
    FROM poliza_movements m
    INNER JOIN polizas p ON p.id = m.poliza_id
    WHERE m.id = ? AND p.company_id = ? AND m.account_id = ?
  `);
  const insertMatchStmt = db.prepare(`
    INSERT INTO bank_statement_matches (
      id, company_id, bank_line_id, movement_id, poliza_id, matched_amount
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(bank_line_id, movement_id) DO UPDATE SET
      poliza_id = excluded.poliza_id,
      matched_amount = excluded.matched_amount,
      created_at = datetime('now')
  `);
  const updateLineStmt = db.prepare(
    'UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ? AND company_id = ? AND matched_movement_id IS NULL'
  );

  const matchedLineIds: string[] = [];
  const globallyMatchedMovIds = collectAllMatchedMovementIdsSqlite(db, companyId);

  const tx = db.transaction(() => {
    for (const item of items) {
      const movementIds =
        'movementIds' in item ? item.movementIds : item.movements.map((m) => m.movementId);
      const uniqueIds = [...new Set(movementIds.filter(Boolean))];
      if (uniqueIds.length < 2) continue;

      const lineRow = selectLineStmt.get(item.bankLineId, companyId, accountId) as {
        id: string;
        ejercicio: number;
        periodo: number;
        cargo_banco: number;
        abono_banco: number;
        matched_movement_id: string | null;
      } | null;
      if (!lineRow || lineRow.matched_movement_id) continue;

      assertPeriodOpen(companyId, Number(lineRow.ejercicio), Number(lineRow.periodo));

      const lineSign = isCompatibleBankMovementSign({
        cargoBanco: Number(lineRow.cargo_banco),
        abonoBanco: Number(lineRow.abono_banco),
        cargoContable: Number(lineRow.abono_banco) > 0 ? 1 : 0,
        abonoContable: Number(lineRow.cargo_banco) > 0 ? 1 : 0
      });
      if (!lineSign.direction || lineSign.bankAmountCents <= 0) continue;

      const resolvedMovs: Array<{ movementId: string; polizaId: string; amount: number; cents: number }> = [];
      let allValid = true;
      for (const movId of uniqueIds) {
        if (globallyMatchedMovIds.has(movId)) {
          allValid = false;
          break;
        }
        const movRow = selectMovStmt.get(movId, companyId, accountId) as {
          movement_id: string;
          poliza_id: string;
          cargo: number;
          abono: number;
          ejercicio: number;
          periodo: number;
        } | null;
        if (!movRow) {
          allValid = false;
          break;
        }
        assertPeriodOpen(companyId, Number(movRow.ejercicio), Number(movRow.periodo));
        const signCheck = isCompatibleBankMovementSign({
          cargoBanco: Number(lineRow.cargo_banco),
          abonoBanco: Number(lineRow.abono_banco),
          cargoContable: Number(movRow.cargo),
          abonoContable: Number(movRow.abono)
        });
        if (!signCheck.compatible || signCheck.bookAmountCents <= 0) {
          allValid = false;
          break;
        }
        resolvedMovs.push({
          movementId: movRow.movement_id,
          polizaId: movRow.poliza_id,
          amount: fromCents(signCheck.bookAmountCents),
          cents: signCheck.bookAmountCents
        });
      }

      if (!allValid || resolvedMovs.length < 2) continue;

      const totalMovCents = resolvedMovs.reduce((acc, m) => acc + m.cents, 0);
      if (Math.abs(totalMovCents - lineSign.bankAmountCents) > 5) continue;

      const updRes = updateLineStmt.run(resolvedMovs[0]?.movementId ?? null, item.bankLineId, companyId);
      if (updRes.changes === 0) continue;

      for (const mov of resolvedMovs) {
        insertMatchStmt.run(
          `bsm_${crypto.randomUUID().slice(0, 12)}`,
          companyId,
          item.bankLineId,
          mov.movementId,
          mov.polizaId,
          mov.amount
        );
        globallyMatchedMovIds.add(mov.movementId);
      }
      matchedLineIds.push(item.bankLineId);
    }
  });

  tx();

  return {
    appliedCount: matchedLineIds.length,
    matchedLineIds,
    matches: listBankN1MatchesRepo(companyId),
    reconciliation: getBankReconciliation(companyId, accountId, effectiveYear, effectivePeriod)
  };
}
