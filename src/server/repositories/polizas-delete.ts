import { db, type PolizaDbRow } from '../connection';
import { clearBankMatchesForPolizaTx } from './bank-reconciliation-helpers';
import { ensureBankN1MatchesTable } from './bank-n1-history';
import { assertPeriodOpen } from './period-locks.repo';
import { revertAssetLinksForDeletedPolizaTx } from './polizas-asset-links.repo';
import { assertPolizaEditableByActor } from './polizas-review.repo';
import { reconcileRemovedPolizaCfdisTx } from './polizas-cfdi-links';

export function deletePolizaTransaction(
  polizaId: string,
  opts: { skipAssetRevert?: boolean; actorRole?: string | null } = {}
): boolean {
  const existing = db.query('SELECT * FROM polizas WHERE id = ?').get(polizaId) as PolizaDbRow | null;
  if (!existing) return false;

  assertPolizaEditableByActor(existing, opts.actorRole);
  assertPeriodOpen(existing.company_id, Number(existing.ejercicio), Number(existing.periodo));

  const tx = db.transaction(() => {
    const linkedDocs = db
      .prepare<{ uuid: string }, [string, string]>('SELECT uuid FROM cfdi_documents WHERE company_id = ? AND poliza_id = ?')
      .all(existing.company_id, polizaId);
    db.prepare('DELETE FROM poliza_cfdis WHERE poliza_id = ?').run(polizaId);
    reconcileRemovedPolizaCfdisTx(
      db,
      existing.company_id,
      polizaId,
      linkedDocs.map((d) => d.uuid)
    );
    ensureBankN1MatchesTable(db);
    clearBankMatchesForPolizaTx(db, polizaId);
    if (!opts.skipAssetRevert) {
      revertAssetLinksForDeletedPolizaTx(polizaId, existing.company_id, existing.concepto, existing.origin);
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'inventory_periods'").get()) {
      db.prepare('UPDATE inventory_periods SET poliza_id = NULL WHERE company_id = ? AND poliza_id = ?').run(
        existing.company_id,
        polizaId
      );
    }
    const res = db.prepare('DELETE FROM polizas WHERE id = ?').run(polizaId);
    return res.changes > 0;
  });
  return tx();
}
