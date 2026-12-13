import type { SQLQueryBindings } from 'bun:sqlite';
import { db, type PolizaDbRow } from '../connection';
import {
  assertAccountingInvariant,
  fromCents,
  toCents,
  validateDoubleEntryMovements
} from '../../shared/accounting-engine';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { Poliza, PolizaReviewStatus, PolizaType } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { clearBankMatchesForPolizaTx } from './bank-reconciliation-helpers';
import { ensureBankN1MatchesTable } from './bank-n1.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { revertAssetLinksForDeletedPolizaTx } from './polizas-asset-links.repo';
import {
  assertPolizaEditableByActor,
  resolveInitialReviewStatus
} from './polizas-review.repo';
import {
  collectPolizaCfdiUuidsRepo,
  getPolizaById,
  reconcileRemovedPolizaCfdisTx,
  syncPolizaCfdisTx
} from './polizas.repo';

// NASA Power of 10 - Regla 3 (H-14): Sentencias SQL preparadas de forma perezosa
let _insertPolizaStmt: ReturnType<typeof db.prepare> | null = null;
export const insertPolizaStmt = {
  run: (...args: SQLQueryBindings[]) => {
    if (!_insertPolizaStmt) {
      _insertPolizaStmt = db.prepare(`
        INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, created_at, review_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
    }
    const normalized = args.length === 11
      ? [...args.slice(0, 10), null, null, args[10]!, 'APROBADA']
      : args.length === 13
        ? [...args.slice(0, 13), 'APROBADA']
        : args.length >= 14 ? args.slice(0, 14) : [...args, ...Array(13 - args.length).fill(null), 'APROBADA'];
    return _insertPolizaStmt.run(...normalized);
  }
};

let _insertMovementStmt: ReturnType<typeof db.prepare> | null = null;
export const insertMovementStmt = {
  run: (...args: SQLQueryBindings[]) => {
    if (!_insertMovementStmt) {
      _insertMovementStmt = db.prepare(`
        INSERT INTO poliza_movements (
          id, poliza_id, account_id, account_code, account_name, referencia, concepto, cargo, abono, cfdi_uuid,
          payment_method_sat, bank_code_ori, account_ori, bank_code_dest, account_dest,
          beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id,
          cargo_me, abono_me, tipo_cambio, line_position
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
    }
    const padded = args.length >= 23 ? args.slice(0, 23) : [...args, ...Array(23 - args.length).fill(null)];
    return _insertMovementStmt.run(...padded);
  }
};

let _maxFolioQuery: ReturnType<typeof db.prepare> | null = null;
export const maxFolioQuery = {
  get: (...args: SQLQueryBindings[]) => {
    if (!_maxFolioQuery) {
      _maxFolioQuery = db.prepare(`
        SELECT COALESCE(MAX(folio), 0) as max_folio
        FROM polizas
        WHERE company_id = ? AND tipo = ? AND ejercicio = ? AND periodo = ?
      `);
    }
    return _maxFolioQuery.get(...args);
  }
};

export interface PolizaMovementWriteInput {
  accountId: string;
  referencia?: string;
  concepto?: string;
  cargo: number;
  abono: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  cfdiUuid?: string | null;
  paymentMethodSat?: string | null;
  bankCodeOri?: string | null;
  accountOri?: string | null;
  bankCodeDest?: string | null;
  accountDest?: string | null;
  beneficiaryName?: string | null;
  beneficiaryRfc?: string | null;
  chequeNum?: string | null;
  businessSegmentId?: string | null;
}

const optFxAmount = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? fromCents(toCents(n)) : null;
};

const optFxRate = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(6)) : null;
};

function insertMovementRow(
  movId: string,
  polizaId: string,
  acc: { id: string; code: string; name: string },
  m: PolizaMovementWriteInput,
  fallbackRef: string,
  fallbackConcepto: string,
  movUuid: string | null,
  position: number
): void {
  insertMovementStmt.run(
    movId, polizaId, acc.id, acc.code, acc.name,
    m.referencia || fallbackRef, m.concepto || fallbackConcepto,
    fromCents(toCents(m.cargo)), fromCents(toCents(m.abono)), movUuid,
    m.paymentMethodSat ?? null, m.bankCodeOri ?? null, m.accountOri ?? null,
    m.bankCodeDest ?? null, m.accountDest ?? null, m.beneficiaryName ?? null,
    m.beneficiaryRfc ?? null, m.chequeNum ?? null, m.businessSegmentId ?? null,
    optFxAmount(m.cargoMe), optFxAmount(m.abonoMe), optFxRate(m.tipoCambio), position
  );
}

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
  assertPeriodOpen(existing.company_id, Number(existing.ejercicio), Number(existing.periodo));

  const accounts = getAccounts(existing.company_id);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  validateDoubleEntryMovements(input.movements, accById);

  const tipo = input.tipo ?? existing.tipo;
  const fecha = input.fecha ?? existing.fecha;
  const hasExplicitUuids = input.cfdiUuid !== undefined || input.cfdiUuids !== undefined;
  const prevLinkRows = db
    .query('SELECT cfdi_uuid FROM poliza_cfdis WHERE poliza_id = ?')
    .all(polizaId) as Array<{ cfdi_uuid: string }>;
  const prevMovRows = db
    .query('SELECT cfdi_uuid FROM poliza_movements WHERE poliza_id = ?')
    .all(polizaId) as Array<{ cfdi_uuid: string | null }>;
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
      const movUuid = m.cfdiUuid?.trim().toUpperCase() || cfdiUuid || null;
      insertMovementRow(
        `${polizaId}_m${idx + 1}_${Date.now().toString(36)}`, polizaId, acc, m,
        `${tipo.slice(0, 1)}-${nextFolio}`, input.concepto, movUuid, idx + 1
      );
    }
  });

  tx();
  return true;
}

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
      .prepare('SELECT uuid FROM cfdi_documents WHERE company_id = ? AND poliza_id = ?')
      .all(existing.company_id, polizaId) as Array<{ uuid: string }>;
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
