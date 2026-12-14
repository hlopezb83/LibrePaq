import { fromCents, sumCents } from '../../shared/engine/invariants-and-math';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { Poliza, PolizaType } from '../../shared/types';

export function collectPolizaCfdiUuids(
  headerCfdiUuid?: string | null,
  headerCfdiUuids?: ReadonlyArray<string> | null,
  movements?: ReadonlyArray<{ cfdiUuid?: string | null }>
): string[] {
  const seen = new Set<string>();
  const add = (val?: string | null) => {
    const clean = val?.trim().toUpperCase();
    if (clean) seen.add(clean);
  };
  if (headerCfdiUuids) {
    for (const u of headerCfdiUuids) add(u);
  }
  add(headerCfdiUuid);
  if (movements) {
    for (const m of movements) add(m.cfdiUuid);
  }
  return Array.from(seen);
}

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
  const movsList = Array.isArray(movementsRaw)
    ? sortPolizaMovementRows(movementsRaw as Array<Record<string, unknown>>)
    : [];
  const opt = (v: unknown) => (v ? String(v) : null);
  const optNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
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
    cargoMe: optNum(m.cargo_me ?? m.cargoMe),
    abonoMe: optNum(m.abono_me ?? m.abonoMe),
    tipoCambio: optNum(m.tipo_cambio ?? m.tipoCambio),
    cfdiUuid: opt(m.cfdi_uuid),
    paymentMethodSat: opt(m.payment_method_sat),
    bankCodeOri: opt(m.bank_code_ori),
    accountOri: opt(m.account_ori),
    bankCodeDest: opt(m.bank_code_dest),
    accountDest: opt(m.account_dest),
    beneficiaryName: opt(m.beneficiary_name),
    beneficiaryRfc: opt(m.beneficiary_rfc),
    chequeNum: opt(m.cheque_num),
    businessSegmentId: opt(m.business_segment_id)
  }));

  const rawLinks = Array.isArray(cfdiLinksRaw)
    ? cfdiLinksRaw
    : Array.isArray(row.poliza_cfdis)
      ? (row.poliza_cfdis as Array<Record<string, unknown>>)
      : [];
  const linkUuids = rawLinks
    .map((l) => (l && typeof l === 'object' ? (l as { cfdi_uuid?: unknown }).cfdi_uuid : null))
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  const cfdiUuids = collectPolizaCfdiUuids(
    row.cfdi_uuid ? String(row.cfdi_uuid) : null,
    linkUuids,
    movements
  );

  const totalCargosCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonosCents = sumCents(movements.map((m) => m.abono));
  const totalCargos = fromCents(totalCargosCents);
  const totalAbonos = fromCents(totalAbonosCents);
  const isBalanced = totalCargosCents === totalAbonosCents && totalCargosCents > 0;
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
    totalCargos,
    totalAbonos,
    isBalanced,
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    movements
  };
}
