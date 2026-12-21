import { db, type PolizaDbRow, type PolizaMovementDbRow } from '../connection';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { Poliza, PolizaMovement } from '../../shared/types';
import { collectPolizaCfdiUuidsRepo } from './polizas-cfdi-links';

function mapPolizaMovementRow(m: PolizaMovementDbRow & Record<string, unknown>): PolizaMovement {
  const optNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    id: m.id,
    polizaId: m.poliza_id,
    accountId: m.account_id,
    accountCode: m.account_code,
    accountName: m.account_name,
    referencia: m.referencia,
    concepto: m.concepto,
    cargo: Number(m.cargo),
    abono: Number(m.abono),
    cargoMe: optNum(m.cargo_me),
    abonoMe: optNum(m.abono_me),
    tipoCambio: optNum(m.tipo_cambio),
    cfdiUuid: m.cfdi_uuid,
    paymentMethodSat: m.payment_method_sat ? String(m.payment_method_sat) : null,
    bankCodeOri: m.bank_code_ori ? String(m.bank_code_ori) : null,
    accountOri: m.account_ori ? String(m.account_ori) : null,
    bankCodeDest: m.bank_code_dest ? String(m.bank_code_dest) : null,
    accountDest: m.account_dest ? String(m.account_dest) : null,
    beneficiaryName: m.beneficiary_name ? String(m.beneficiary_name) : null,
    beneficiaryRfc: m.beneficiary_rfc ? String(m.beneficiary_rfc) : null,
    chequeNum: m.cheque_num ? String(m.cheque_num) : null,
    businessSegmentId: m.business_segment_id ? String(m.business_segment_id) : null
  };
}

export function getPolizas(companyId: string, ejercicio?: number, periodo?: number, ids?: string[]): Poliza[] {
  let sql = 'SELECT * FROM polizas WHERE company_id = ?';
  const params: Array<string | number> = [companyId];
  if (ejercicio) {
    sql += ' AND ejercicio = ?';
    params.push(ejercicio);
  }
  if (periodo) {
    sql += ' AND periodo = ?';
    params.push(periodo);
  }
  if (ids) {
    if (!ids.length) return [];
    sql += ' AND id IN (SELECT value FROM json_each(?))';
    params.push(JSON.stringify(ids));
  }
  sql += ' ORDER BY fecha DESC, folio DESC';

  const polizaRows = db.query<PolizaDbRow, (string | number)[]>(sql).all(...params);
  if (polizaRows.length === 0) return [];

  const polizaIds = JSON.stringify(polizaRows.map((p) => p.id));
  const allMovRows = db
    .query<PolizaMovementDbRow, string[]>(`SELECT * FROM poliza_movements WHERE poliza_id IN (SELECT value FROM json_each(?)) ORDER BY poliza_id, line_position, rowid`)
    .all(polizaIds);

  const linkMap = new Map<string, string[]>();
  try {
    const linkRows = db
      .query<{ poliza_id: string; cfdi_uuid: string }, string[]>(`SELECT poliza_id, cfdi_uuid FROM poliza_cfdis WHERE poliza_id IN (SELECT value FROM json_each(?))`)
      .all(polizaIds);
    for (const lr of linkRows) {
      const list = linkMap.get(lr.poliza_id) ?? [];
      list.push(lr.cfdi_uuid);
      linkMap.set(lr.poliza_id, list);
    }
  } catch {
    // Fallback when poliza_cfdis is not yet initialized
  }

  const movMap = new Map<string, PolizaMovement[]>();
  for (const m of allMovRows) {
    let list = movMap.get(m.poliza_id);
    if (!list) {
      list = [];
      movMap.set(m.poliza_id, list);
    }
    list.push(mapPolizaMovementRow(m as PolizaMovementDbRow & Record<string, unknown>));
  }

  return polizaRows.map((p) => {
    const rawP = p as PolizaDbRow & { reversed_poliza_id?: string | null; system_job_key?: string | null };
    const movements = movMap.get(p.id) || [];
    const totalCargosCents = sumCents(movements.map((m) => m.cargo));
    const totalAbonosCents = sumCents(movements.map((m) => m.abono));
    const cfdiUuids = collectPolizaCfdiUuidsRepo(p.cfdi_uuid, linkMap.get(p.id), movements);

    return {
      id: p.id,
      companyId: p.company_id,
      tipo: p.tipo,
      folio: Number(p.folio),
      fecha: p.fecha,
      ejercicio: Number(p.ejercicio),
      periodo: Number(p.periodo),
      concepto: p.concepto,
      cfdiUuid: p.cfdi_uuid ?? cfdiUuids[0] ?? null,
      cfdiUuids,
      origin: p.origin,
      reversedPolizaId: rawP.reversed_poliza_id ?? null,
      systemJobKey: rawP.system_job_key ?? null,
      reviewStatus: (p.review_status as Poliza['reviewStatus']) || 'APROBADA',
      reviewedBy: p.reviewed_by ?? null,
      reviewedAt: p.reviewed_at ?? null,
      approvedBy: p.approved_by ?? null,
      approvedAt: p.approved_at ?? null,
      totalCargos: fromCents(totalCargosCents),
      totalAbonos: fromCents(totalAbonosCents),
      isBalanced: totalCargosCents === totalAbonosCents && totalCargosCents > 0,
      createdAt: p.created_at,
      movements
    };
  });
}

export function getPolizaById(polizaId: string, companyId?: string): Poliza | null {
  const p = db.query('SELECT * FROM polizas WHERE id = ? AND (? IS NULL OR company_id = ?)')
    .get(polizaId, companyId ?? null, companyId ?? null) as PolizaDbRow | null;
  if (!p) return null;

  const movRows = db
    .query<PolizaMovementDbRow, [string]>('SELECT * FROM poliza_movements WHERE poliza_id = ? ORDER BY line_position, rowid')
    .all(polizaId);

  let linkUuids: string[] = [];
  try {
    const linkRows = db
      .query<{ cfdi_uuid: string }, [string]>('SELECT cfdi_uuid FROM poliza_cfdis WHERE poliza_id = ?')
      .all(polizaId);
    linkUuids = linkRows.map((l) => l.cfdi_uuid);
  } catch {
    // Fallback
  }

  const movements: PolizaMovement[] = movRows.map((m) =>
    mapPolizaMovementRow(m as PolizaMovementDbRow & Record<string, unknown>)
  );

  const totalCargosCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonosCents = sumCents(movements.map((m) => m.abono));
  const cfdiUuids = collectPolizaCfdiUuidsRepo(p.cfdi_uuid, linkUuids, movements);

  const rawP = p as PolizaDbRow & { reversed_poliza_id?: string | null; system_job_key?: string | null };
  return {
    id: p.id,
    companyId: p.company_id,
    tipo: p.tipo,
    folio: Number(p.folio),
    fecha: p.fecha,
    ejercicio: Number(p.ejercicio),
    periodo: Number(p.periodo),
    concepto: p.concepto,
    cfdiUuid: p.cfdi_uuid ?? cfdiUuids[0] ?? null,
    cfdiUuids,
    origin: p.origin,
    reversedPolizaId: rawP.reversed_poliza_id ?? null,
    systemJobKey: rawP.system_job_key ?? null,
    reviewStatus: (p.review_status as Poliza['reviewStatus']) || 'APROBADA',
    reviewedBy: p.reviewed_by ?? null,
    reviewedAt: p.reviewed_at ?? null,
    approvedBy: p.approved_by ?? null,
    approvedAt: p.approved_at ?? null,
    totalCargos: fromCents(totalCargosCents),
    totalAbonos: fromCents(totalAbonosCents),
    isBalanced: totalCargosCents === totalAbonosCents && totalCargosCents > 0,
    createdAt: p.created_at,
    movements
  };
}
