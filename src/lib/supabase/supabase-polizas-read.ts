import { readRows } from './validated-rows';
import {
  collectPolizaCfdiUuids, movementPaymentDetails, optionalMovementNumber, polizaTotals
} from '../../shared/poliza-movements';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { Poliza, PolizaType } from '../../shared/types';

export { collectPolizaCfdiUuids };

/** Ordena movimientos numéricamente por `line_position` o sufijo legado `_mN` / `_N`. */
export function sortPolizaMovementRows<
  T extends { id?: unknown; line_position?: unknown; linePosition?: unknown }
>(rows: ReadonlyArray<T>): T[] {
  const orderOf = (row: T, fallback: number): number => {
    const raw = row.line_position ?? row.linePosition;
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
      return Number(raw);
    }
    const match = typeof row.id === 'string' ? /(?:_m|_)(\d{1,6})$/.exec(row.id.trim()) : null;
    return match ? Number(match[1]) : fallback + 1_000_000;
  };
  return rows
    .map((row, origIdx) => ({ row, origIdx, order: orderOf(row, origIdx) }))
    .sort((a, b) => a.order - b.order || a.origIdx - b.origIdx)
    .map((entry) => entry.row);
}

export function mapSupabasePoliza(
  row: Record<string, unknown>,
  movementsRaw: unknown = [],
  cfdiLinksRaw?: unknown
): Poliza {
  const movsList = sortPolizaMovementRows(readRows(movementsRaw ?? []));
  const opt = (v: unknown) => (v ? String(v) : null);
  const movements = movsList.map((m, idx: number) => ({
    id: String(m.id || `mov_${idx}`),
    polizaId: String(m.poliza_id || row.id),
    accountId: String(m.account_id || ''),
    accountCode: String(m.account_code || ''),
    accountName: String(m.account_name || ''),
    referencia: String(m.referencia || ''),
    concepto: String(m.concepto || ''),
    cargo: Number(m.cargo || 0),
    abono: Number(m.abono || 0),
    cargoMe: optionalMovementNumber(m.cargo_me ?? m.cargoMe),
    abonoMe: optionalMovementNumber(m.abono_me ?? m.abonoMe),
    tipoCambio: optionalMovementNumber(m.tipo_cambio ?? m.tipoCambio),
    cfdiUuid: opt(m.cfdi_uuid),
    ...movementPaymentDetails(m)
  }));

  const rawLinks = readRows(cfdiLinksRaw ?? row.poliza_cfdis ?? []);
  const linkUuids = rawLinks
    .map((l) => l.cfdi_uuid)
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  const cfdiUuids = collectPolizaCfdiUuids(
    row.cfdi_uuid ? String(row.cfdi_uuid) : null,
    linkUuids,
    movements
  );

  const fallbackPeriod = getCurrentFiscalPeriod();

  return {
    id: String(row.id),
    companyId: String(row.company_id),
    tipo: row.tipo as PolizaType,
    folio: Number(row.folio || 1),
    fecha: typeof row.fecha === 'string' ? row.fecha.split('T')[0]! : String(row.fecha),
    ejercicio: Number(row.ejercicio || fallbackPeriod.year),
    periodo: Number(row.periodo || fallbackPeriod.period),
    concepto: String(row.concepto || ''),
    cfdiUuid: row.cfdi_uuid ? String(row.cfdi_uuid) : (cfdiUuids[0] ?? null),
    cfdiUuids,
    origin: (row.origin as Poliza['origin']) || 'MANUAL',
    reversedPolizaId: opt(row.reversed_poliza_id ?? row.reversedPolizaId),
    systemJobKey: opt(row.system_job_key ?? row.systemJobKey),
    reviewStatus: (opt(row.review_status ?? row.reviewStatus) as Poliza['reviewStatus']) || 'APROBADA',
    reviewedBy: opt(row.reviewed_by ?? row.reviewedBy),
    reviewedAt: opt(row.reviewed_at ?? row.reviewedAt),
    approvedBy: opt(row.approved_by ?? row.approvedBy),
    approvedAt: opt(row.approved_at ?? row.approvedAt),
    ...polizaTotals(movements),
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    movements
  };
}
