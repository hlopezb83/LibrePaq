import { db, type PolizaDbRow } from '../connection';
import { assertAccountingInvariant, validateDoubleEntryMovements } from '../../shared/accounting-engine';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { Poliza, PolizaReviewStatus, PolizaType } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { clearBankMatchesForPolizaTx } from './bank-reconciliation-helpers';
import { ensureBankN1MatchesTable } from './bank-n1-history';
import { assertPeriodOpen } from './period-locks.repo';
import { assertPolizaEditableByActor, resolveInitialReviewStatus } from './polizas-review.repo';
import { collectPolizaCfdiUuidsRepo, syncPolizaCfdisTx } from './polizas-cfdi-links';
import { getPolizaById } from './polizas-read';
import { insertPolizaStmt, maxFolioQuery, type PolizaMovementWriteInput, insertMovementRow } from './polizas-statements';
export { insertPolizaStmt, insertMovementStmt, maxFolioQuery, type PolizaMovementWriteInput } from './polizas-statements';
export { deletePolizaTransaction } from './polizas-delete';

export function createPolizaTransaction(input: {
  companyId: string;
  ejercicio: number;
  periodo: number;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuid: string | null;
  cfdiUuids?: string[];
  origin: 'MANUAL' | 'ADD_AUTO';
  reversedPolizaId?: string | null;
  systemJobKey?: string | null;
  reviewStatus?: PolizaReviewStatus;
  actorRole?: string | null;
  movements: ReadonlyArray<PolizaMovementWriteInput>;
}): Poliza {
  assertPeriodOpen(input.companyId, input.ejercicio, input.periodo);

  const accounts = getAccounts(input.companyId);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  validateDoubleEntryMovements(input.movements, accById);

  const allUuids = collectPolizaCfdiUuidsRepo(input.cfdiUuid, input.cfdiUuids, input.movements);
  const primaryUuid = input.cfdiUuid?.trim().toUpperCase() || allUuids[0] || null;
  const maxRow = maxFolioQuery.get(
    input.companyId,
    input.tipo,
    input.ejercicio,
    input.periodo
  ) as { max_folio: number } | null;
  const nextFolio = (maxRow?.max_folio ?? 0) + 1;
  const polizaId = `pol_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const reversedPolizaId = input.reversedPolizaId?.trim() || null;
  const systemJobKey = input.systemJobKey?.trim() || null;
  const reviewStatus = resolveInitialReviewStatus(input.reviewStatus, input.actorRole);

  const tx = db.transaction(() => {
    insertPolizaStmt.run(
      polizaId, input.companyId, input.tipo, nextFolio, input.fecha, input.ejercicio, input.periodo,
      input.concepto, primaryUuid, input.origin, reversedPolizaId, systemJobKey, now, reviewStatus
    );
    for (let idx = 0; idx < input.movements.length; idx += 1) {
      const m = input.movements[idx];
      if (!m) continue;
      const acc = accById.get(m.accountId);
      assertAccountingInvariant(acc !== undefined, 'ACCOUNT_NOT_FOUND', `Cuenta contable inválida: ${m.accountId}`);
      const movUuid = m.cfdiUuid?.trim().toUpperCase() || primaryUuid || null;
      insertMovementRow(`${polizaId}_m${idx + 1}`, polizaId, acc, m, `${input.tipo.slice(0, 1)}-${nextFolio}`, input.concepto, movUuid, idx + 1);
    }
    syncPolizaCfdisTx(db, input.companyId, polizaId, [], allUuids);
  });

  tx();

  const created = getPolizaById(polizaId);
  assertAccountingInvariant(created !== null, 'POLIZA_NOT_CREATED', 'Error al leer la póliza creada.');
  return created;
}

export function updatePolizaTransaction(
  polizaId: string,
  input: {
    tipo?: PolizaType;
    preserveUnlinkedCfdi?: boolean;
    fecha?: string;
    periodo?: number | null;
    concepto: string;
    cfdiUuid?: string | null;
    cfdiUuids?: string[];
    actorRole?: string | null;
    movements: ReadonlyArray<PolizaMovementWriteInput>;
  }
): boolean {
  const existing = db.query('SELECT * FROM polizas WHERE id = ?').get(polizaId) as PolizaDbRow | null;
  if (!existing) return false;

  assertPolizaEditableByActor(existing, input.actorRole);
  if (db.query('SELECT 1 FROM inventory_periods WHERE company_id = ? AND poliza_id = ?').get(existing.company_id, polizaId) ||
      db.query('SELECT 1 FROM fixed_assets WHERE company_id = ? AND baja_poliza_id = ?').get(existing.company_id, polizaId)) {
    throw new Error('Revierte la póliza vinculada a inventario o baja de activo antes de modificarla.');
  }
  assertPeriodOpen(existing.company_id, Number(existing.ejercicio), Number(existing.periodo));

  const accounts = getAccounts(existing.company_id);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  validateDoubleEntryMovements(input.movements, accById);

  const tipo = input.tipo ?? existing.tipo;
  const fecha = input.fecha ?? existing.fecha;
  const hasExplicitUuids = input.cfdiUuid !== undefined || input.cfdiUuids !== undefined;
  const prevLinkRows = db
    .query<{ cfdi_uuid: string }, [string]>('SELECT cfdi_uuid FROM poliza_cfdis WHERE poliza_id = ?')
    .all(polizaId);
  const prevMovRows = db
    .query<{ cfdi_uuid: string | null }, [string]>('SELECT cfdi_uuid FROM poliza_movements WHERE poliza_id = ?')
    .all(polizaId);
  const prevUuids = collectPolizaCfdiUuidsRepo(
    existing.cfdi_uuid,
    prevLinkRows.map((l) => l.cfdi_uuid),
    prevMovRows.map((m) => ({ cfdiUuid: m.cfdi_uuid }))
  );
  const nextUuids = hasExplicitUuids
    ? collectPolizaCfdiUuidsRepo(input.cfdiUuid, input.cfdiUuids, input.movements)
    : collectPolizaCfdiUuidsRepo(existing.cfdi_uuid, prevUuids, input.movements);
  const cfdiUuid =
    (input.cfdiUuid !== undefined ? input.cfdiUuid?.trim().toUpperCase() || null : existing.cfdi_uuid) ??
    nextUuids[0] ??
    null;

  const explicitPeriodo =
    input.periodo !== undefined
      ? (input.periodo ?? undefined)
      : fecha === existing.fecha
        ? Number(existing.periodo)
        : undefined;

  const { ejercicio: newYear, periodo: newPeriod } = resolvePolizaYearPeriod(
    fecha,
    explicitPeriodo,
    Number(existing.ejercicio),
    Number(existing.periodo)
  );

  if (newYear !== Number(existing.ejercicio) || newPeriod !== Number(existing.periodo)) {
    assertPeriodOpen(existing.company_id, newYear, newPeriod);
  }

  const periodOrTypeChanged =
    tipo !== existing.tipo ||
    newYear !== Number(existing.ejercicio) ||
    newPeriod !== Number(existing.periodo);
  const nextFolio = periodOrTypeChanged
    ? Number(
        (maxFolioQuery.get(existing.company_id, tipo, newYear, newPeriod) as {
          max_folio?: number;
        } | null)?.max_folio ?? 0
      ) + 1
    : Number(existing.folio);

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE polizas SET tipo = ?, folio = ?, fecha = ?, ejercicio = ?, periodo = ?, concepto = ?, cfdi_uuid = ? WHERE id = ?
    `).run(tipo, nextFolio, fecha, newYear, newPeriod, input.concepto, cfdiUuid || null, polizaId);

    syncPolizaCfdisTx(db, existing.company_id, polizaId, prevUuids, nextUuids);

    ensureBankN1MatchesTable(db);
    clearBankMatchesForPolizaTx(db, polizaId);
    db.prepare('DELETE FROM poliza_movements WHERE poliza_id = ?').run(polizaId);

    for (let idx = 0; idx < input.movements.length; idx += 1) {
      const m = input.movements[idx];
      if (!m) continue;
      const acc = accById.get(m.accountId);
      assertAccountingInvariant(
        acc !== undefined,
        'ACCOUNT_NOT_FOUND',
        `Cuenta inválida: ${m.accountId}`
      );
      const movUuid = input.preserveUnlinkedCfdi && m.cfdiUuid === null ? null : m.cfdiUuid?.trim().toUpperCase() || cfdiUuid || null;
      insertMovementRow(
        `${polizaId}_m${idx + 1}_${Date.now().toString(36)}`, polizaId, acc, m,
        `${tipo.slice(0, 1)}-${nextFolio}`, input.concepto, movUuid, idx + 1
      );
    }
  });

  tx();
  return true;
}
