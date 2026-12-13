import { fromCents, sumCents, toCents } from '../../shared/engine/invariants-and-math';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { Poliza, PolizaType } from '../../shared/types';
import { getRequiredSupabase, supabase } from '../supabase';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { reconcileRemovedPolizaCfdiLinks } from './supabase-polizas-cfdi-helpers';
import {
  assertSupabasePeriodOpen,
  resolveAccountsMap,
  resolveNextSupabasePolizaFolio
} from './supabase-polizas-locks';

export { assertSupabasePeriodOpen, resolveAccountsMap, resolveNextSupabasePolizaFolio };

export interface PolizaMovementInput {
  accountId: string;
  accountCode?: string;
  accountName?: string;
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

export async function syncUpdatedPolizaCfdiLink(
  compId: string,
  polizaId: string,
  prevUuidsInput: string | null | undefined | ReadonlyArray<string>,
  nextUuidsInput: string | null | ReadonlyArray<string>
): Promise<void> {
  if (!supabase) return;
  const toList = (v: string | null | undefined | ReadonlyArray<string>): string[] =>
    Array.isArray(v)
      ? Array.from(new Set(v.map((u) => u.trim().toUpperCase()).filter(Boolean)))
      : typeof v === 'string' && v.trim()
        ? [v.trim().toUpperCase()]
        : [];
  const prevUuids = toList(prevUuidsInput);
  const nextUuids = toList(nextUuidsInput);
  const nextSet = new Set(nextUuids);
  const removedUuids = prevUuids.filter((u) => !nextSet.has(u));

  const { error: delLinksErr } = await supabase
    .from('poliza_cfdis')
    .delete()
    .eq('poliza_id', polizaId);
  if (delLinksErr) throw new Error(delLinksErr.message);

  if (removedUuids.length > 0) {
    await reconcileRemovedPolizaCfdiLinks(compId, polizaId, removedUuids);
  }

  if (nextUuids.length > 0) {
    const linkRows = nextUuids.map((u) => ({
      id: `pc_${crypto.randomUUID().slice(0, 12)}`,
      company_id: compId,
      poliza_id: polizaId,
      cfdi_uuid: u
    }));
    const { error: pcErr } = await supabase.from('poliza_cfdis').insert(linkRows);
    if (pcErr) throw new Error(pcErr.message);

    const { error: cfdiErr } = await supabase
      .from('cfdi_documents')
      .update({ poliza_id: polizaId })
      .eq('company_id', compId)
      .in('uuid', nextUuids);
    if (cfdiErr) throw new Error(cfdiErr.message);
  }
}

export function buildPolizaMovementInsertRows(
  polizaId: string,
  movements: ReadonlyArray<PolizaMovementInput>,
  accMap: ReadonlyMap<string, { code: string; name: string }>,
  defaultConcepto: string,
  cfdiUuid?: string | null
) {
  const headerUuid = cfdiUuid?.trim().toUpperCase() || null;
  const optAmt = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? fromCents(toCents(n)) : null;
  };
  const optTc = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(6)) : null;
  };
  return movements.map((m, idx) => {
    const cached = accMap.get(m.accountId);
    const explicitMovUuid = m.cfdiUuid?.trim().toUpperCase() || null;
    const movUuid = explicitMovUuid ?? headerUuid;
    return {
      id: `mov_${polizaId}_${idx + 1}`,
      poliza_id: polizaId,
      account_id: m.accountId,
      account_code: cached?.code || m.accountCode || '',
      account_name: cached?.name || m.accountName || '',
      referencia: m.referencia || '',
      concepto: m.concepto || defaultConcepto,
      // Ronda 16 (P2-09): persistir exactamente lo validado en centavos (paridad SQLite).
      cargo: fromCents(toCents(Number(m.cargo || 0))),
      abono: fromCents(toCents(Number(m.abono || 0))),
      cargo_me: optAmt(m.cargoMe),
      abono_me: optAmt(m.abonoMe),
      tipo_cambio: optTc(m.tipoCambio),
      cfdi_uuid: movUuid,
      payment_method_sat: m.paymentMethodSat || null,
      bank_code_ori: m.bankCodeOri || null,
      account_ori: m.accountOri || null,
      bank_code_dest: m.bankCodeDest || null,
      account_dest: m.accountDest || null,
      beneficiary_name: m.beneficiaryName || null,
      beneficiary_rfc: m.beneficiaryRfc || null,
      cheque_num: m.chequeNum || null,
      business_segment_id: m.businessSegmentId || null,
      line_position: idx + 1
    };
  });
}

export async function fetchPolizaCfdisMap(
  polizaIds: readonly string[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!supabase || polizaIds.length === 0) return map;
  for (const chunk of chunkArray(polizaIds, 150)) {
    try {
      const data = await fetchAllRows(async (from, to) =>
        getRequiredSupabase()
          .from('poliza_cfdis')
          .select('poliza_id, cfdi_uuid')
          .in('poliza_id', chunk)
          .order('id', { ascending: true })
          .range(from, to)
      );
      for (const row of data as Array<{ poliza_id?: string; cfdi_uuid?: string }>) {
        if (!row.poliza_id || !row.cfdi_uuid) continue;
        const list = map.get(row.poliza_id) ?? [];
        list.push(row.cfdi_uuid);
        map.set(row.poliza_id, list);
      }
    } catch {
      // Ignorar si poliza_cfdis no está disponible en instancias previas a Ronda 4
    }
  }
  return map;
}

export async function clearSupabaseBankMatchesForPoliza(
  companyId: string,
  polizaId: string,
  movIds: readonly string[]
): Promise<void> {
  if (!supabase) return;

  const affectedLineIds = new Set<string>();
  const { data: byPoliza, error: byPolErr } = await supabase
    .from('bank_statement_matches')
    .select('bank_line_id')
    .eq('company_id', companyId)
    .eq('poliza_id', polizaId);
  if (byPolErr) throw new Error(byPolErr.message);
  for (const row of (byPoliza || []) as Array<{ bank_line_id?: string }>) {
    if (row.bank_line_id) affectedLineIds.add(String(row.bank_line_id));
  }

  for (const idChunk of chunkArray(movIds, 100)) {
    const { data: byMov, error: byMovErr } = await supabase
      .from('bank_statement_matches')
      .select('bank_line_id')
      .eq('company_id', companyId)
      .in('movement_id', idChunk);
    if (byMovErr) throw new Error(byMovErr.message);
    for (const row of (byMov || []) as Array<{ bank_line_id?: string }>) {
      if (row.bank_line_id) affectedLineIds.add(String(row.bank_line_id));
    }

    const { error: unmatchMovErr } = await supabase
      .from('bank_statement_lines')
      .update({ matched_movement_id: null })
      .eq('company_id', companyId)
      .in('matched_movement_id', idChunk);
    if (unmatchMovErr) throw new Error(unmatchMovErr.message);
  }

  const lineIdList = Array.from(affectedLineIds);
  for (const lineChunk of chunkArray(lineIdList, 100)) {
    const { error: unmatchLineErr } = await supabase
      .from('bank_statement_lines')
      .update({ matched_movement_id: null })
      .eq('company_id', companyId)
      .in('id', lineChunk);
    if (unmatchLineErr) throw new Error(unmatchLineErr.message);
    const { error: delLineMatchErr } = await supabase
      .from('bank_statement_matches')
      .delete()
      .eq('company_id', companyId)
      .in('bank_line_id', lineChunk);
    if (delLineMatchErr) throw new Error(delLineMatchErr.message);
  }
  const { error: delPolMatchErr } = await supabase
    .from('bank_statement_matches')
    .delete()
    .eq('company_id', companyId)
    .eq('poliza_id', polizaId);
  if (delPolMatchErr) throw new Error(delPolMatchErr.message);
}
