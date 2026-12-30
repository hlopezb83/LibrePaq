import { db, type PolizaDbRow, type PolizaMovementDbRow } from '../connection';
import { movementPaymentDetails, optionalMovementNumber, polizaTotals } from '../../shared/poliza-movements';
import type { Poliza, PolizaMovement } from '../../shared/types';
import { collectPolizaCfdiUuidsRepo } from './polizas-cfdi-links';

type MovementRow = PolizaMovementDbRow & Record<string, unknown>;

function mapPolizaMovementRow(m: MovementRow): PolizaMovement {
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
    cargoMe: optionalMovementNumber(m.cargo_me),
    abonoMe: optionalMovementNumber(m.abono_me),
    tipoCambio: optionalMovementNumber(m.tipo_cambio),
    cfdiUuid: m.cfdi_uuid,
    ...movementPaymentDetails(m)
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
    .query<MovementRow, string[]>(`SELECT * FROM poliza_movements WHERE poliza_id IN (SELECT value FROM json_each(?)) ORDER BY poliza_id, line_position, rowid`)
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
    list.push(mapPolizaMovementRow(m));
  }

  return polizaRows.map(p => mapPoliza(p, movMap.get(p.id) ?? [], linkMap.get(p.id)));
}

export function getPolizaById(polizaId: string, companyId?: string): Poliza | null {
  const p = db.query<PolizaDbRow, [string, string | null, string | null]>('SELECT * FROM polizas WHERE id = ? AND (? IS NULL OR company_id = ?)')
    .get(polizaId, companyId ?? null, companyId ?? null);
  if (!p) return null;

  const movRows = db
    .query<MovementRow, [string]>('SELECT * FROM poliza_movements WHERE poliza_id = ? ORDER BY line_position, rowid')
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

  return mapPoliza(p, movRows.map(mapPolizaMovementRow), linkUuids);
}

function mapPoliza(p: PolizaDbRow, movements: PolizaMovement[], linkUuids?: string[]): Poliza {
  const cfdiUuids = collectPolizaCfdiUuidsRepo(p.cfdi_uuid, linkUuids, movements);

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
    reversedPolizaId: p.reversed_poliza_id ?? null,
    systemJobKey: p.system_job_key ?? null,
    reviewStatus: p.review_status || 'APROBADA',
    reviewedBy: p.reviewed_by ?? null,
    reviewedAt: p.reviewed_at ?? null,
    approvedBy: p.approved_by ?? null,
    approvedAt: p.approved_at ?? null,
    ...polizaTotals(movements),
    createdAt: p.created_at,
    movements
  };
}
