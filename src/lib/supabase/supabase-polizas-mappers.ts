import { polizaLinks } from './query-contracts';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { getRequiredSupabase, supabase } from '../supabase';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { reconcileRemovedPolizaCfdiLinks } from './supabase-polizas-cfdi-helpers';
import { assertSupabasePeriodOpen, resolveAccountsMap, resolveNextSupabasePolizaFolio } from './supabase-polizas-locks';
export { collectPolizaCfdiUuids, sortPolizaMovementRows, mapSupabasePoliza } from './supabase-polizas-read';
export { clearSupabaseBankMatchesForPoliza } from './supabase-polizas-bank-cleanup';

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
  cfdiUuid?: string | null,
  preserveUnlinkedCfdi = false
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
    // En edición null conserva una partida sin CFDI. Una partida nueva sin valor hereda la cabecera.
    const movUuid = preserveUnlinkedCfdi && m.cfdiUuid === null ? null : explicitMovUuid ?? headerUuid;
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
  polizaIds: readonly string[], strict = false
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
      for (const row of polizaLinks.parse(data)) {
        if (!row.poliza_id || !row.cfdi_uuid) continue;
        const list = map.get(row.poliza_id) ?? [];
        list.push(row.cfdi_uuid);
        map.set(row.poliza_id, list);
      }
    } catch (error) {
      if (strict) throw error;
      // Ignorar si poliza_cfdis no está disponible en instancias previas a Ronda 4
    }
  }
  return map;
}
