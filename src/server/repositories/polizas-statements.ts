import type { SQLQueryBindings } from 'bun:sqlite';
import { db } from '../connection';
import { fromCents, toCents } from '../../shared/accounting-engine';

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
    if (normalized[9] === 'ADD_AUTO') normalized[13] = 'BORRADOR';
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

export function insertMovementRow(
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
